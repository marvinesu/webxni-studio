import type {ImpactData} from '../shared/impact';
import type {CloudReport,EdgeData} from '../shared/cloudflare';
import {edgeTotals} from '../shared/cloudflare';
import {cloudflareData,edgeDates,readZone,routeCounts,scopeHosts} from './cloudflare-data';
import {audit,digest,fail,rate,requireAccess} from './policy';
import {connect,connection,connectionError} from './providers';
import {credential,saveCredential} from './vault';
import {network,type Site,type SiteContext} from './sites';
import type {Env} from './router';

type Target={domain:string;aliases:string};
type Link={property:string;hosts:string;generation:string};
type Grant={key:string;zone:string;account:string;generation:string};
const provider='cloudflare';
const targetQuery=`SELECT w.canonical_domain domain,coalesce(i.aliases,'[]') aliases
  FROM operational_sites w JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
  LEFT JOIN site_inventory i ON i.website_id=w.id WHERE w.id=?`;
const hostsFor=(r:Target)=>scopeHosts(r.domain,JSON.parse(r.aliases));
async function current(db:D1Database,site:Site){
  network(site);
  const row=await db.prepare(targetQuery).bind(site.id).first<Target>();
  if(!row||row.domain!==site.canonical_domain)fail(409,'The domain changed. Check the website record.');
  return {domain:row.domain,hosts:hostsFor(row)};
}
async function collect(env:Env,site:Site,key:string,days:number,original?:Grant){
  const db=env.WEBXNI_DB!,now=Date.now();
  edgeDates(days,now);
  const {domain,hosts}=await current(db,site);
  await rate(db,'cloudflare:'+site.id,10,600);
  const access=await readZone(env,key,domain,hosts);
  if(original&&(original.zone!==access.zone||original.account!==access.account))
    fail(409,'The Cloudflare zone or account changed. Reconnect it to this site.');
  const data=await cloudflareData(env,access,days,now);
  const paths=await db.prepare(`SELECT json_extract(j.value,'$.path') AS path FROM
    (SELECT report FROM discovery_reports WHERE website_id=? AND json_extract(report,'$.domain')=?
    AND json_extract(report,'$.state') IN ('ready','partial') ORDER BY rowid DESC LIMIT 1) r,
    json_each(r.report,'$.pages') j LIMIT 100`).bind(site.id,domain).all<{path:string}>();
  data.routes=await routeCounts(env,access,days,paths.results.map(r=>r.path),now);
  if(JSON.stringify((await current(db,site)).hosts)!==JSON.stringify(data.hosts))
    fail(409,'Reporting scope changed. Review the site record.');
  return {access,data};
}
async function reportStatement(db:D1Database,site:Site,data:EdgeData,generation:string){
  const report=JSON.stringify(data),checksum=await digest(report);
  return db.prepare(`INSERT INTO cloudflare_reports(id,website_id,domain,hosts,origin,starts,ends,period_days,report,checksum,captured_at)
    SELECT ?,w.id,w.canonical_domain,?,'connection',?,?,?,?,?,? FROM operational_sites w
    JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
    JOIN site_connections c ON c.website_id=w.id AND c.provider='cloudflare' AND c.state!='disconnected'
    WHERE w.id=? AND w.business_id=? AND w.canonical_domain=? AND json_extract(c.public_config,'$.generation')=?
    ON CONFLICT(website_id,domain,hosts,origin,starts,ends,period_days) DO UPDATE SET
      report=excluded.report,checksum=excluded.checksum,captured_at=excluded.captured_at`)
    .bind(crypto.randomUUID(),JSON.stringify(data.hosts),data.starts,data.ends,data.days,report,checksum,new Date().toISOString(),
      site.id,site.business_id,site.canonical_domain,generation);
}
export async function linkCloudflare(c:SiteContext,key:string){
  requireAccess(c.owner);
  const {env,db,site,id,user,b}=c;
  const {access,data}=await collect(env,site,key,28);
  const generation=crypto.randomUUID();
  const config:Link={property:site.canonical_domain,hosts:data.hosts.join(', '),generation};
  const grant:Grant={key,zone:access.zone,account:access.account,generation};
  const results=await db.batch([
    await saveCredential(env,id,provider,user,grant),connect(db,id,provider,'connected',config,true),
    await reportStatement(db,site,data,generation),
    audit(db,b,user,'cloudflare.connect','website',id,{hosts:data.hosts,period:data.days,browser:data.browser})
  ]);
  if(!results[2].meta.changes)fail(409,'Site access changed. Verify the website.');
}
export async function refreshCloudflare(env:Env,site:Site,days:number,actor:string){
  const db=env.WEBXNI_DB!,id=site.id;
  const row=await connection<Link>(db,id,provider);
  if(!row)fail(409,'Connect Cloudflare Analytics before requesting a refresh.');
  const {hosts}=await current(db,site);
  const grant=await credential<Grant>(env,id,provider);
  if(!grant||row.config.property!==site.canonical_domain||row.config.hosts!==hosts.join(', ')||row.config.generation!==grant.generation)
    fail(409,'Reconnect the current Cloudflare zone and confirm the hostnames.');
  try{
    const {data}=await collect(env,site,grant.key,days,grant);
    const same=await connection<Link>(db,id,provider);
    if(same?.public_config!==row.public_config)fail(409,'Connection changed while synchronizing.');
    const result=await db.batch([
      await reportStatement(db,site,data,grant.generation),
      db.prepare(`UPDATE site_connections SET state='connected',last_sync=CURRENT_TIMESTAMP,last_error=NULL,updated_at=CURRENT_TIMESTAMP
        WHERE website_id=? AND provider='cloudflare' AND public_config=? AND state!='disconnected' AND changes()=1`).bind(id,row.public_config),
      audit(db,site.business_id,actor,'metrics.sync','website',id,{provider,days,starts:data.starts,ends:data.ends,browser:data.browser},actor==='scheduler'?'system':'user')]);
    if(!result[0].meta.changes)fail(409,'Website or connection changed. No report saved.');
    return edgeTotals(data);
  }catch(e){
    if((await connection<Link>(db,id,provider))?.public_config===row.public_config)await connectionError(db,id,provider,e);
    throw e;
  }
}
type Stored={origin:CloudReport['origin'];captured_at:string;report:string;checksum:string};
export async function latestCloudflare(db:D1Database,id:string,days:number,ends?:string):Promise<CloudReport|null>{
  if(days!==7&&days!==28)return null;
  const target=await db.prepare(targetQuery).bind(id).first<Target>();
  if(!target)return null;
  const hosts=JSON.stringify(hostsFor(target));
  const row=await db.prepare(`SELECT r.origin,r.captured_at,r.report,r.checksum FROM cloudflare_reports r
    WHERE r.website_id=? AND r.domain=? AND r.hosts=? AND r.period_days=? AND (? IS NULL OR r.ends=?) AND
    (r.origin='operator' OR EXISTS(SELECT 1 FROM site_connections c WHERE c.website_id=r.website_id
      AND c.provider='cloudflare' AND c.state!='disconnected' AND json_extract(c.public_config,'$.property')=r.domain))
    ORDER BY r.ends DESC,r.captured_at DESC LIMIT 1`)
    .bind(id,target.domain,hosts,days,ends??null,ends??null).first<Stored>();
  if(!row||await digest(row.report)!==row.checksum)return null;
  const data=JSON.parse(row.report) as EdgeData;
  if(data.days!==days||ends&&data.ends!==ends||JSON.stringify(data.hosts)!==hosts)return null;
  return {...data,origin:row.origin,checksum:row.checksum,capturedAt:row.captured_at};
}

// Match supplemental snapshots without replacing the original baseline or
// inventing a zero if a full interval has no saved report. A single read
// covers all the windows displayed on the Impact screen.
export async function matchTraffic(db:D1Database,id:string,samples:(ImpactData|null)[]){
  const target=await db.prepare(targetQuery).bind(id).first<Target>();
  if(!target)return;
  const active=samples.filter(s=>s?.window&&s.domain===target.domain&&(s.days===7||s.days===28)) as ImpactData[];
  if(!active.length)return;
  const windows=active.map(s=>({...s.window,days:s.days})),hosts=JSON.stringify(hostsFor(target));
  const rows=await db.prepare(`SELECT r.report,r.checksum,r.captured_at,r.origin FROM cloudflare_reports r
    WHERE r.website_id=? AND r.domain=? AND r.hosts=? AND EXISTS(SELECT 1 FROM json_each(?) w
      WHERE r.starts=json_extract(w.value,'$.starts') AND r.ends=json_extract(w.value,'$.ends') AND r.period_days=json_extract(w.value,'$.days'))
    AND (r.origin='operator' OR EXISTS(SELECT 1 FROM site_connections c WHERE c.website_id=r.website_id
      AND c.provider='cloudflare' AND c.state!='disconnected' AND json_extract(c.public_config,'$.property')=r.domain))
    ORDER BY r.captured_at DESC LIMIT 60`).bind(id,target.domain,hosts,JSON.stringify(windows)).all<Stored>();
  for(const row of rows.results){
    if(await digest(row.report)!==row.checksum)continue;
    const data=JSON.parse(row.report) as EdgeData;
    if(JSON.stringify(data.hosts)!==hosts)continue;
    for(const s of active){
      if(s.cloudflare||data.starts!==s.window!.starts||data.ends!==s.window!.ends||data.days!==s.days)continue;
      const item=s.path?data.routes?.pages.find(r=>r.path===s.path):data.edge;
      if(!item)continue;
      const {requests,visits,notFound,serverErrors}=item;
      s.cloudflare={hosts:data.hosts,capturedAt:row.captured_at,checksum:row.checksum,
        totals:{requests,visits,notFound,serverErrors,...(!s.path&&typeof data.pageLoads==='number'?{pageLoads:data.pageLoads}:{})}};
    }
  }
}
