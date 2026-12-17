import {z} from 'zod';
import type { Env } from './router';
import {audit, canSite, fail, isAdmin, isOwner, requireAccess, respond, readBody, digest, rate, type Session} from './policy';
import {publicDomain, boundedText} from './public-site';

export interface Site {
  id:string; business_id:string; name:string; canonical_domain:string; repository_full_name:string;
  production_branch:string; adapter:string; cloudflare_project:string|null; status:string;
  state:'active'|'paused'|'deleted'; platform:string|null; authorized:number; enabled:number;
}
export interface SiteContext {
  request: Request; env: Env; db:D1Database; site:Site; session:Session; url: URL;
  b:string; id:string; user:string; owner:boolean; admin:boolean; edit:boolean; review:boolean;
}

export const siteQuery = `SELECT w.*,coalesce(o.state,'active') state,i.platform,
  EXISTS(SELECT 1 FROM site_permissions p WHERE p.website_id=w.id AND p.authorized_host=w.canonical_domain) authorized,
  EXISTS(SELECT 1 FROM operational_sites e WHERE e.id=w.id) enabled
  FROM websites w LEFT JOIN site_operations o ON o.website_id=w.id
  LEFT JOIN site_inventory i ON i.website_id=w.id`;
export async function findSite(db:D1Database, id:string) {
  return await db.prepare(siteQuery+' WHERE w.id=?').bind(id).first<Site>();
}
export function active(site:Site) {
  if(!site.enabled) fail(409,'This website is paused or deleted in Studio. An owner must resume it.');
}
export function network(site:Site) {
  active(site);
  requireAccess(site.authorized && publicDomain(site.canonical_domain),'Verify control of this domain first');
}
export async function context(request: Request, env:Env, session:Session, b:string, id:string):Promise<SiteContext> {
  const db=env.WEBXNI_DB;
  if(!db) fail(503,'Database unavailable');
  const site=await findSite(db,id);
  if(!site || site.business_id!==b) fail(404,'Website not found');
  requireAccess(canSite(session,b,id));
  const owner=isOwner(session,b);
  if(site.status==='archived'&&!owner)fail(404,'Website not found');
  return {request,env,session,site,db,b,id,user:session.userId,url:new URL(request.url),
    owner,admin:isAdmin(session),edit:canSite(session,b,id,'edit'),review:canSite(session,b,id,'review')};
}

const date=z.iso.date().refine(s=>s>='2000-01-01' && s<'2200-01-01').nullable();
const dateBody=z.object({action:z.literal('subscription'),renewOn:date,dnsRenewOn:date,alignDns:z.boolean(),pauseOnExpiry:z.boolean()}).strict();
const change=z.discriminatedUnion('action',[dateBody,
  z.object({action:z.enum(['pause','resume','delete','restore']),confirmDomain:z.string(),reason:z.string().trim().max(240).default('')}).strict(),
  z.object({action:z.literal('verify')}).strict(),
]);

const inventoryQuery = `SELECT w.id,w.name,w.canonical_domain domain,w.business_id businessId,w.adapter,w.status,
 w.repository_full_name repository,w.production_branch branch,w.cloudflare_project deployment,
 b.name business, o.renew_on renewOn,o.dns_renew_on dnsRenewOn,COALESCE(o.align_dns,0) alignDns,
 COALESCE(o.pause_on_expiry,0) pauseOnExpiry,o.reason,coalesce(o.state,'active') state,
 w.id IN (SELECT id FROM operational_sites) enabled,o.deleted_at deletedAt,
 EXISTS(SELECT 1 FROM github_snapshots h WHERE h.website_id=w.id AND h.business_id=w.business_id AND h.domain=w.canonical_domain
  AND h.commit_sha=i.verified_sha AND h.repository=w.repository_full_name AND h.branch=w.production_branch) hasSnapshot,
 p.website_id IS NOT NULL AND p.authorized_host=w.canonical_domain AS authorized,
 r.public_status liveStatus,r.visible liveVisible,r.checked_at liveChecked,json_extract(r.policy,'$.pauseOn') livePauseOn,
 json_extract(r.policy,'$.paused') livePaused,i.platform,i.aliases,i.observed,i.checked_at checkedAt,i.domain_verified_at domainVerifiedAt,
 i.repository_verified_at repositoryVerifiedAt,i.deployment_verified_at deploymentVerifiedAt,
 i.adapter_verified_at adapterVerifiedAt,i.verified_sha verifiedSha,i.deployed_version deployedVersion,i.notes,
 rc.registered_domain registryDomain,rc.expires_on registryExpires,rc.checked_at registryChecked
 FROM websites w JOIN businesses b ON b.id=w.business_id
 LEFT JOIN site_operations o ON o.website_id=w.id LEFT JOIN site_inventory i ON i.website_id=w.id
 LEFT JOIN runtime_links r ON r.website_id=w.id LEFT JOIN site_permissions p ON p.website_id=w.id
 LEFT JOIN registry_checks rc ON rc.website_id=w.id AND rc.domain=w.canonical_domain AND p.authorized_host=w.canonical_domain
 WHERE b.organization_id='webxni' AND b.status!='archived'`;
type InventoryRow={id:string;businessId:string;status:string;aliases:string|null;observed:string|null;domain:string;authorized:number};
const inventoryMap=(row:InventoryRow)=>({...row,aliases:JSON.parse(row.aliases||'[]'),observed:JSON.parse(row.observed||'{}')});
export async function portfolio(env:Env, session:Session) {
  const db=env.WEBXNI_DB;
  if(!db)fail(503,'Website directory unavailable');
  const sites=await db.prepare(inventoryQuery+' ORDER BY b.name,w.name').all<InventoryRow>();
  return respond({sites:sites.results.filter(x=>isOwner(session,x.businessId)||
      (x.status!=='archived'&&canSite(session,x.businessId,x.id))).map(inventoryMap)});
}
async function dnsProof(c:SiteContext) {
  return 'webxni='+await digest([c.env.APP_ENV,c.b,c.id,c.site.canonical_domain].join(':'));
}
async function verify(c:SiteContext){
  const host=c.site.canonical_domain;
  if(!publicDomain(host))fail(400,'Use a public website domain');
  await rate(c.db,'verification:'+c.id,4,600);
  const address='https://cloudflare-dns.com/dns-query?type=TXT&name=_webxni.'+host;
  const res=await (c.env.SITE_FETCH??fetch)(address,{redirect:'error',headers:{accept:'application/dns-json'},signal:AbortSignal.timeout(8000)});
  if(!res.ok)fail(502,'DNS lookup failed');
  const data=JSON.parse(await boundedText(res,65000)) as {Answer?:{data:string;type:number;name:string}[]};
  const proof=await dnsProof(c);
  if(!data.Answer?.some(r=>r.type===16&&r.name.replace(/\.$/,'')==='_webxni.'+host&&r.data.replaceAll('"','')===proof))
    fail(409,'The verification TXT record is not visible yet.');
  await c.db.batch([
    c.db.prepare(`INSERT INTO site_permissions (website_id,authorized_host,authorized_by) VALUES(?,?,?)
      ON CONFLICT(website_id) DO UPDATE SET authorized_host=excluded.authorized_host,authorized_by=excluded.authorized_by,authorized_at=CURRENT_TIMESTAMP`).bind(c.id,host,c.user),
    c.db.prepare(`INSERT INTO site_inventory(website_id,platform,domain_verified_at) VALUES(?,'unconfirmed',CURRENT_TIMESTAMP)
      ON CONFLICT(website_id) DO UPDATE SET domain_verified_at=excluded.domain_verified_at`).bind(c.id),
    audit(c.db,c.b,c.user,'domain.verify','website',c.id,{host})
  ]);
}

export async function operations(c:SiteContext) {
  const {db,b,id,user,request,site}=c;
  if(request.method==='POST'){
    requireAccess(c.owner,'Only an owner can change the subscription or website state');
    const input=change.parse(await readBody(request));
    await db.prepare('INSERT OR IGNORE INTO site_operations(website_id) VALUES(?)').bind(id).run();
    if(input.action==='verify') { active(site); await verify(c); }
    else if(input.action==='subscription') {
      if(site.state==='deleted')fail(409,'Restore this website first');
      const renewal=input.alignDns?input.dnsRenewOn:input.renewOn;
      if((input.alignDns||input.pauseOnExpiry)&&!renewal)fail(400,'Choose the renewal date');
      await db.batch([
        db.prepare(`UPDATE site_operations SET renew_on=?,dns_renew_on=?,align_dns=?,pause_on_expiry=?,
          updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE website_id=? AND state!='deleted'`)
          .bind(renewal,input.dnsRenewOn,+input.alignDns,+input.pauseOnExpiry,user,id),
        audit(db,b,user,'site.subscription','website',id,{...input,renewOn:renewal}),
      ]);
      await expireSubscriptions(db,id);
    } else {
      const op=input.action;
      if(op==='delete'&&await db.prepare('SELECT 1 FROM runtime_links WHERE website_id=?').bind(id).first())
        fail(409,'Disconnect the Live site in Settings before moving this website to the trash.');
      if(input.confirmDomain.trim().toLowerCase()!==site.canonical_domain)fail(409,'Type the canonical domain to confirm');
      if((op==='delete'&&site.state==='deleted')||(op==='restore'&&site.state!=='deleted')||
        (op==='pause'&&site.state!=='active')||(op==='resume'&&site.state!=='paused'))fail(409,'Website state has changed. Reload the directory.');
      if(op==='resume'&&await db.prepare(`SELECT 1 FROM site_operations WHERE website_id=? AND pause_on_expiry=1 AND renew_on<=date('now')`)
        .bind(id).first())fail(409,'Renew the subscription or turn off automatic pause before resuming');
      const state=op==='delete'?'deleted':op==='resume'?'active':'paused';
      const statements=[
        db.prepare(`UPDATE site_operations SET state=?,reason=?,updated_by=?,updated_at=CURRENT_TIMESTAMP,
          paused_at=CASE WHEN ?='paused' THEN CURRENT_TIMESTAMP ELSE NULL END,
          deleted_at=CASE WHEN ?='deleted' THEN CURRENT_TIMESTAMP ELSE NULL END,
          previous_status=CASE WHEN ?='deleted' THEN ? ELSE previous_status END WHERE website_id=? AND state=?`)
          .bind(state,input.reason,user,state,state,state,site.status,id,site.state),
      ];
      if(op==='delete')statements.push(db.prepare(`UPDATE websites SET status='archived' WHERE id=? AND business_id=?`).bind(id,b));
      if(op==='restore')statements.push(
        db.prepare('DELETE FROM site_permissions WHERE website_id=?').bind(id),
        db.prepare('UPDATE site_inventory SET domain_verified_at=NULL,deployment_verified_at=NULL WHERE website_id=?').bind(id),
        db.prepare(`UPDATE websites SET status=coalesce(
        (SELECT previous_status FROM site_operations WHERE website_id=?),'setup') WHERE id=? AND business_id=?`).bind(id,id,b));
      statements.push(audit(db,b,user,'site.'+op,'website',id,{state,reason:input.reason}));
      await db.batch(statements);
    }
  }
  const row=await db.prepare(inventoryQuery+' AND w.id=?').bind(id).first<InventoryRow>();
  if(!row)fail(404,'Website not found');
  return respond({site:inventoryMap(row),dnsProof:!row.authorized&&c.owner?await dnsProof(c):null});
}

export async function expireSubscriptions(db:D1Database,id?:string) {
  const expired=await db.prepare(`SELECT w.id,w.business_id FROM websites w JOIN site_operations o ON o.website_id=w.id
    WHERE state='active' AND pause_on_expiry=1 AND renew_on<=date('now') AND (? IS NULL OR w.id=?) LIMIT 50`)
    .bind(id??null,id??null).all<{id:string;business_id:string}>();
  for(const w of expired.results){
    const moved=await db.prepare(`UPDATE site_operations SET state='paused',paused_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP,
      reason='Annual renewal due',updated_by='scheduler' WHERE website_id=? AND state='active' AND pause_on_expiry=1 AND renew_on<=date('now')
      RETURNING website_id`).bind(w.id).first();
    if(moved)await audit(db,w.business_id,'scheduler','site.expired','website',w.id,{},'system').run();
  }
}
