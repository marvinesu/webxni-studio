import {z} from 'zod';
import {clarityReport,hasTotals,type ClaritySnapshot,type ClarityList} from '../shared/clarity';
import {audit,digest,fail,isAdmin,rate,readBody,requireAccess,respond,type Session} from './policy';
import {hostKey} from './public-site';
import {network,type SiteContext} from './sites';
import type {Env} from './router';

export async function clarityList(env:Env,session:Session){
  requireAccess(isAdmin(session));
  const db=env.WEBXNI_DB;
  if(!db)fail(503,'Studio storage unavailable');
  const sites=await db.prepare(`SELECT w.id,w.business_id businessId,w.canonical_domain domain,
    json_extract(i.observed,'$.observedClarity') observed,json_extract(c.public_config,'$.property') linked,
    (SELECT r.project FROM clarity_snapshots r WHERE r.website_id=w.id ORDER BY ends DESC LIMIT 1) project,
    (SELECT max(r.ends) FROM clarity_snapshots r WHERE r.website_id=w.id AND r.domain=w.canonical_domain) last
    FROM verified_agency_sites w JOIN site_inventory i ON i.website_id=w.id
    LEFT JOIN site_connections c ON c.website_id=w.id AND c.provider='clarity' AND c.state!='disconnected'
    ORDER BY w.canonical_domain`).all<ClarityList['sites'][number]>();
  const account=await db.prepare('SELECT clarity_email FROM agency_preferences WHERE owner_id=?').bind(session.userId).first<string>('clarity_email');
  return respond({account:account??'',sites:sites.results} satisfies ClarityList);
}
export async function claritySnapshots(db:D1Database,id:string):Promise<ClaritySnapshot[]>{
  const {results}=await db.prepare(`SELECT r.id,r.body,r.imported_at importedAt FROM clarity_snapshots r
    JOIN verified_agency_sites w ON w.id=r.website_id AND w.business_id=r.business_id AND w.canonical_domain=r.domain
    WHERE w.id=? ORDER BY r.ends DESC LIMIT 12`).bind(id).all<{id:string;body:string;importedAt:string}>();
  return results.map(({body,...r})=>({...r,...clarityReport.parse(JSON.parse(body))}));
}
const change=z.discriminatedUnion('action',[
  z.object({action:z.literal('import'),confirmDomain:z.string().max(253),singleSite:z.literal(true),report:clarityReport}).strict(),
  z.object({action:z.literal('remove'),id:z.uuid(),confirmDomain:z.string().max(253)}).strict()
]);
export async function reviewClarity(c:SiteContext) {
  const {request,admin,db,b,user,id,site}=c;
  requireAccess(admin&&request.method==='POST');
  const data=change.parse(await readBody(request,6000));
  const domain=site.canonical_domain;
  if(data.confirmDomain!==domain)fail(409,'Confirm the registered domain.');
  await rate(db,'mcp:'+user,110,3600);
  if(data.action==='remove'){
    const row=await db.prepare(`DELETE FROM clarity_snapshots WHERE id=? AND website_id=? AND business_id=? AND domain=? RETURNING checksum`)
      .bind(data.id,id,b,domain).first<{checksum:string}>();
    if(!row)fail(404,'Report not found');
    await audit(db,b,user,'clarity.snapshot.remove','website',id,{snapshot:data.id,checksum:row.checksum}).run();
    return respond({removed:true});
  }
  network(site);
  const report=data.report,{entry,start,end,captured,version}=report;
  requireAccess(entry.domain===hostKey(domain),'Only an exact project hostname can be imported.');
  if(!hasTotals(entry))fail(409,'No recognized Clarity metrics to import. Check the project and availability.');
  const body=JSON.stringify(report),checksum=await digest(body);
  const prior=await db.prepare('SELECT checksum FROM clarity_snapshots WHERE website_id=? AND starts=? AND ends=?').bind(id,start,end)
    .first<string>('checksum');
  if(prior===checksum)return respond({duplicate:true});
  if(prior)fail(409,'An earlier import covers this week. Review it in Insights before replacing.');
  const snapshot=crypto.randomUUID();
  try{
    await db.batch([
      db.prepare(`INSERT INTO clarity_snapshots(id,website_id,business_id,domain,project,starts,ends,captured,version,body,checksum,imported_by)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(snapshot,id,b,domain,entry.project,start,end,captured,version,body,checksum,user),
      audit(db,b,user,'clarity.snapshot.import','website',id,{snapshot,start,end,checksum,source:'Owner-reviewed MCP upload'})]);
  }catch{fail(409,'Check the Clarity project, tracking tag and existing website match. The import was not saved.');}
  return respond({id:snapshot},201);
}
