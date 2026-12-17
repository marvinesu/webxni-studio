import {z} from 'zod';
import {audit,digest,fail,rate,readBody,requireAccess,respond} from './policy';
import {network,type SiteContext} from './sites';
import {seal,unseal} from './vault';
import type {Env} from './router';
import type {ImportedContact,InboxStatus} from '../shared/existing-inboxes';

const columns={
  service:`id,created_at,name,phone,email,postal_code postcode,service,message,source_path path,status FROM website_leads`,
  project:`id,created_at,trim(coalesce(first_name,'')||' '||coalesce(last_name,'')) name,
    phone,email,zip postcode,project service,details message,status FROM leads`,
  contact:`id,created_at,name,phone,email,business_name company,service_needed service,message FROM leads`
};
type Source={website_id:string;business_id:string;domain:string;project:string;template:keyof typeof columns;
  source_key:string;enabled:number;mixed:number;last_row:number;last_success:string|null;last_issue:string|null;
  checked_at:string;next_run:number;approved_by:string;lease:string;lease_until:number};
type ForeignSubmission=Record<string,unknown>&{ordinal:number;id:string|number;created_at:string};
const fromLink=` FROM existing_inboxes i JOIN operational_sites w ON w.id=i.website_id AND i.business_id=w.business_id
  AND i.domain=w.canonical_domain AND i.project=w.cloudflare_project JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
  JOIN site_inventory v ON v.website_id=w.id AND v.deployment_verified_at IS NOT NULL AND v.domain_verified_at IS NOT NULL`;
const link='SELECT i.*'+fromLink;
const currentOwner=`EXISTS(SELECT 1 FROM studio_memberships m JOIN users u ON m.user_id=u.id
  WHERE u.id=i.approved_by AND u.status='active' AND m.website_id IS NULL
    AND ((m.role='business_owner' AND m.business_id=i.business_id) OR (m.role='webxni_admin' AND m.business_id IS NULL))
    AND NOT EXISTS(SELECT 1 FROM service_identities si WHERE si.user_id=u.id))`;
const allowed=(env:Env)=>env.APP_ENV==='production'||env.APP_ENV==='test';
const sourceDb=(env:Env,row:Source)=>allowed(env)&&/^[a-f0-9]{64}$/.test(row.source_key)&&Object.hasOwn(columns,row.template)?
  env[`INBOX_${row.source_key}`]:undefined;
const clean=(s:unknown,n=160)=>typeof s==='string'||typeof s==='number'?String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,' ').trim().slice(0,n):'';
function normalize(row:ForeignSubmission):ImportedContact{
  const path=clean(row.path,500).split(/[?#]/)[0];
  const date=String(row.created_at||'');
  const timestamp=Date.parse(/Z|[+-]\d\d:\d\d$/i.test(date)?date:date.replace(' ','T')+'Z');
  if(!row.id||!Number.isSafeInteger(row.ordinal)||!Number.isFinite(timestamp))fail(409,'Invalid source identity or date');
  return {name:clean(row.name),phone:clean(row.phone,50),email:clean(row.email,254),service:clean(row.service,240),
    message:clean(row.message,4000),postcode:clean(row.postcode,18),company:clean(row.company),
    path:/^\/(?!\/)[a-z0-9-_/]{0,180}$/i.test(path)?path:'',received:new Date(timestamp).toISOString().slice(0,19).replace('T',' '),
    status:['new','contacted','qualified','estimate','won','lost','spam','archived'].includes(String(row.status))?String(row.status):'new'};
}
function leadStatement(db:D1Database,row:Source,id:string,v:ImportedContact){
  const text=[v.message,v.company?'Organization · '+v.company:'',v.postcode?'Postal code · '+v.postcode:''].filter(Boolean).join('\n');
  // Deliberately separate from signed event receipts and the notification queue.
  return db.prepare(`INSERT INTO leads(id,business_id,website_id,source,name,phone,email,service,message,attribution_json,consent_json,status,created_at,updated_at)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(${link} WHERE i.website_id=? AND i.source_key=? AND (i.mixed=0 OR EXISTS
      (SELECT 1 FROM existing_submissions s WHERE s.website_id=i.website_id AND s.source_key=i.source_key AND s.id=? AND s.state='review')))
    ON CONFLICT(id) DO NOTHING`)
    .bind('import-'+id,row.business_id,row.website_id,row.mixed?'Site form · owner reviewed':'Site form · imported',
      v.name||null,v.phone||null,v.email||null,v.service||null,text||null,JSON.stringify({source:'existing-form',path:v.path}),
      JSON.stringify({origin:'website-database',marketingPermission:'unknown'}),v.status,v.received,v.received,row.website_id,row.source_key,id);
}
const pageSize=16;
export async function copyInbox(env:Env,websiteId?:string){
  if(!allowed(env)||!env.WEBXNI_DB)return;
  const db=env.WEBXNI_DB,lease=crypto.randomUUID();
  const row=await db.prepare(`UPDATE existing_inboxes SET lease=?,lease_until=unixepoch()+180 WHERE website_id=(
    SELECT i.website_id ${fromLink} WHERE i.enabled=1 AND i.lease_until<unixepoch()
      AND ((? IS NULL AND i.next_run<=unixepoch()) OR i.website_id=?)
    ORDER BY i.next_run,i.website_id LIMIT 1) RETURNING *`)
    .bind(lease,websiteId??null,websiteId??null).first<Source>();
  if(!row)return;
  const dbSource=sourceDb(env,row);
  let issue='The source could not be read. Check the verified deployment binding and schema.';
  try{
    const grant=await db.prepare(`${link} WHERE i.website_id=? AND i.lease=? AND ${currentOwner}`)
      .bind(row.website_id,lease).first();
    if(!grant){
      issue='The approving owner is no longer active. Ask a current owner to enable this source.';
      await db.prepare("UPDATE existing_inboxes SET enabled=0 WHERE website_id=? AND lease=?").bind(row.website_id,lease).run();
      fail(403,issue);
    }
    if(!env.VAULT_KEY||!dbSource||dbSource===db)fail(409,issue);
    const rows=await dbSource.prepare('SELECT rowid AS ordinal,'+columns[row.template]+
      ' WHERE rowid>? ORDER BY rowid LIMIT ?').bind(row.last_row,pageSize).all<ForeignSubmission>();
    if(rows.results.length){
      const work:D1PreparedStatement[]=[];
      let last=row.last_row;
      for(const src of rows.results){
        const data=normalize(src);
        if(src.ordinal<=last)fail(409,'Invalid record order');
        last=src.ordinal;
        const id=await digest(JSON.stringify([row.website_id,row.source_key,String(src.id)]));
        const encrypted=row.mixed?await seal(env,row.website_id,'review:'+id,data):null;
        if(!row.mixed)work.push(leadStatement(db,row,id,data));
        work.push(db.prepare(`INSERT INTO existing_submissions(id,website_id,source_key,source_row,received,sealed,lead_id,state)
          VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`).bind(id,row.website_id,row.source_key,src.ordinal,data.received,
          encrypted,row.mixed?null:'import-'+id,row.mixed?'review':'imported'));
      }
      work.unshift(db.prepare(`UPDATE existing_inboxes SET last_row=? WHERE website_id=? AND lease=? AND enabled=1
        AND last_row=? AND source_key=? AND lease_until>unixepoch()`).bind(last,row.website_id,lease,row.last_row,row.source_key));
      // The batch aborts on stale authorization even if a concurrent owner update has issued a new lease.
      work.unshift(db.prepare(`SELECT CASE WHEN EXISTS(${link} WHERE i.website_id=? AND i.lease=? AND i.enabled=1
        AND i.source_key=? AND i.last_row=? AND i.template=? AND i.mixed=? AND i.lease_until>unixepoch() AND ${currentOwner})
        THEN 1 ELSE json('stale inbox lease') END`).bind(row.website_id,lease,row.source_key,row.last_row,row.template,row.mixed));
      work.push(audit(db,row.business_id,'database-import','inbox.import','website',row.website_id,
        {rows:rows.results.length,review:!!row.mixed,source:row.template},'system'));
      await db.batch(work);
    }
    await db.prepare(`UPDATE existing_inboxes SET last_issue=NULL,last_success=CURRENT_TIMESTAMP,lease=NULL,lease_until=0,
      next_run=unixepoch()+? WHERE website_id=? AND lease=?`).bind(rows.results.length===pageSize?0:900,row.website_id,lease).run();
  }catch{
    // Source exceptions can contain database values. Keep a single safe message.
    await db.batch([db.prepare(`UPDATE existing_inboxes SET last_issue=?,lease=NULL,lease_until=0,
      next_run=unixepoch()+3600 WHERE website_id=? AND lease=?`).bind(issue,row.website_id,lease),
      audit(db,row.business_id,'database-import','inbox.import.failed','website',row.website_id,{issue},'system')]);
    if(websiteId)fail(409,issue);
  }
}
const id=z.string().regex(/^[a-f0-9]{64}$/);
const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('sync')}).strict(),
  z.object({action:z.literal('toggle'),enabled:z.boolean(),domain:z.string().max(253)}).strict(),
  z.object({action:z.literal('review'),id}).strict(),
  z.object({action:z.literal('decide'),accept:z.boolean(),id,domain:z.string().max(253)}).strict()
]);
async function status(c:SiteContext,contact?:ImportedContact):Promise<InboxStatus>{
  const row=await c.db.prepare(link+' WHERE i.website_id=?').bind(c.id).first<Source>();
  if(!row||!allowed(c.env))return {source:null};
  const counts=await c.db.prepare('SELECT state,count(*) n FROM existing_submissions WHERE website_id=? AND source_key=? GROUP BY state')
    .bind(c.id,row.source_key).all<{state:string;n:number}>();
  const tally=(s:string)=>counts.results.find(r=>r.state===s)?.n??0;
  const pending=await c.db.prepare(`SELECT id,received FROM existing_submissions WHERE website_id=? AND source_key=? AND state='review'
    ORDER BY received ASC,id LIMIT 50`).bind(c.id,row.source_key).all<{id:string;received:string}>();
  return {source:{enabled:!!row.enabled,mixed:!!row.mixed,ready:!!sourceDb(c.env,row)&&!!c.env.VAULT_KEY,
    checkedAt:row.checked_at,lastSuccess:row.last_success,lastIssue:row.last_issue,nextRun:row.next_run,
    imported:tally('imported'),review:tally('review'),dismissed:tally('dismissed')},pending:pending.results,contact};
}
export async function existingInbox(c:SiteContext){
  requireAccess(c.owner&&!c.session.service);
  if(c.request.method==='GET')return respond(await status(c));
  network(c.site);
  const {db,id,user}=c;
  const row=await db.prepare(link+' WHERE i.website_id=?').bind(id).first<Source>();
  if(!row||!allowed(c.env))fail(404,'No verified form database for this website');
  const op=action.parse(await readBody(c.request,2400));
  if('domain'in op&&op.domain!==c.site.canonical_domain)fail(409,'Confirm the exact website domain');
  if(op.action==='toggle'){
    if(op.enabled&&!sourceDb(c.env,row))fail(409,'Restore this source binding before enabling imports');
    await db.batch([
      db.prepare(`UPDATE existing_inboxes SET enabled=?,next_run=0,approved_at=CURRENT_TIMESTAMP,
        approved_by=?,lease=NULL,lease_until=0,last_issue=NULL WHERE website_id=? AND source_key=?`)
        .bind(+op.enabled,user,id,row.source_key),
      audit(db,c.b,user,op.enabled?'inbox.resume':'inbox.pause','website',id)]);
  }else if(op.action==='sync'){
    if(!row.enabled)fail(409,'Enable this inbox before refreshing');
    await rate(db,'source-read:'+id,6,600);
    await copyInbox(c.env,id);
  }else{
    const entry=await db.prepare(`SELECT sealed FROM existing_submissions
      WHERE id=? AND website_id=? AND source_key=? AND state='review'`).bind(op.id,id,row.source_key).first<string>('sealed');
    if(!entry)fail(404,'Submission unavailable or already reviewed');
    const value=await unseal<ImportedContact>(c.env,id,'review:'+op.id,entry);
    if(op.action==='review'){
      await audit(db,c.b,user,'inbox.inspect','website',id,{submission:op.id}).run();
      return respond(await status(c,value));
    }
    const work:D1PreparedStatement[]=[];
    if(op.accept)work.push(leadStatement(db,row,op.id,value));
    work.push(db.prepare(`UPDATE existing_submissions SET sealed=NULL,state=?,decided_by=?,decided_at=CURRENT_TIMESTAMP,lead_id=?
      WHERE website_id=? AND id=? AND source_key=? AND state='review' AND website_id IN (SELECT id FROM operational_sites)`)
      .bind(op.accept?'imported':'dismissed',user,op.accept?'import-'+op.id:null,id,op.id,row.source_key),
      audit(db,c.b,user,op.accept?'inbox.accept':'inbox.dismiss','website',id,{submission:op.id}));
    const result=await db.batch(work);
    if(!result[work.length-2].meta.changes)fail(409,'Another owner already reviewed this submission');
  }
  return respond(await status(c));
}
