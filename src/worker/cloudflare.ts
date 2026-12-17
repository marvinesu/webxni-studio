import type {ImpactData} from '../shared/impact';
import type {CloudReport,EdgeData} from '../shared/cloudflare';
import {edgeTotals} from '../shared/cloudflare';
import {summarizeErrors} from '../shared/home-errors';
import {readErrorWindows,breakdown,supportingFields,supportingJoin,type SupportingRows} from './home-errors';
import {cloudflareData,edgeDates,readZone,routeCounts,scopeHosts} from './cloudflare-data';
import {audit,digest,fail,rate,requireAccess} from './policy';
import {connection,providerMessage} from './providers';
import {credential,saveCredential} from './vault';
import {network,type Site,type SiteContext} from './sites';
import type {Env} from './router';

type Target={domain:string;aliases:string;epoch:string};
type Link={property:string;hosts:string;generation:string};
type Zone={zone:string;account:string};
type Grant=Zone&{key:string;generation:string};
export type ZoneChoice=Zone&{hosts:string[];epoch:string;expires:number;daily:boolean};
const provider='cloudflare';
// The last connection or access decision invalidates pending confirmations,
// including a disconnect and reconnect in the same second.
export const zoneEpoch=`coalesce((SELECT a.id FROM audit_events a WHERE a.target_type='website' AND a.target_id=w.id AND
  (a.action IN ('cloudflare.connect','site.delete','site.pause','site.expired','domain.verify') OR
   (a.action='connection.remove' AND json_extract(a.details_json,'$.provider')='cloudflare'))
  ORDER BY a.rowid DESC LIMIT 1),'')`;
const targetQuery=`SELECT w.canonical_domain domain,coalesce(i.aliases,'[]') aliases,${zoneEpoch} epoch
  FROM operational_sites w JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
  LEFT JOIN site_inventory i ON i.website_id=w.id WHERE w.id=?`;
const hostsFor=(r:Target)=>scopeHosts(r.domain,JSON.parse(r.aliases));
async function current(db:D1Database,site:Site){
  network(site);
  const row=await db.prepare(targetQuery).bind(site.id).first<Target>();
  if(!row||row.domain!==site.canonical_domain)fail(409,'The domain changed. Check the website record.');
  return {...row,hosts:hostsFor(row)};
}
async function collect(env:Env,site:Site,key:string,days:number,original?:Zone,choice?:ZoneChoice){
  const db=env.WEBXNI_DB!,now=Date.now();
  edgeDates(days,now);
  const {domain,hosts,aliases,epoch}=await current(db,site);
  if(choice&&(choice.epoch!==epoch||choice.expires<=now||JSON.stringify(choice.hosts)!==JSON.stringify(hosts)))
    fail(409,'This match expired or changed. Check the Cloudflare zones again.');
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
  const root=data.routes?.pages.find(p=>p.path==='/');
  if(days===7&&root?.serverErrors&&data.routes?.homeErrors){
    const extra=await readErrorWindows(env,access,{days,starts:data.starts,ends:data.ends,hosts:data.hosts,
      requests:root.requests,serverErrors:root.serverErrors,codes:data.routes.homeErrors});
    if(extra)data.routes.errorWindows=extra;
  }
  if(JSON.stringify((await current(db,site)).hosts)!==JSON.stringify(data.hosts))
    fail(409,'Reporting scope changed. Review the site record.');
  return {access,data,aliases,epoch};
}
async function reportStatement(db:D1Database,site:Site,data:EdgeData,generation:string,aliases:string){
  const report=JSON.stringify(data),checksum=await digest(report);
  return db.prepare(`INSERT INTO cloudflare_reports(id,website_id,domain,hosts,origin,starts,ends,period_days,report,checksum,captured_at)
    SELECT ?,w.id,w.canonical_domain,?,'connection',?,?,?,?,?,? FROM operational_sites w
    JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
    JOIN site_connections c ON c.website_id=w.id AND c.provider='cloudflare' AND c.state!='disconnected'
    LEFT JOIN site_inventory i ON i.website_id=w.id
    WHERE w.id=? AND w.business_id=? AND w.canonical_domain=? AND json_extract(c.public_config,'$.generation')=? AND coalesce(i.aliases,'[]')=?
    ON CONFLICT(website_id,domain,hosts,origin,starts,ends,period_days) DO UPDATE SET
      report=excluded.report,checksum=excluded.checksum,captured_at=excluded.captured_at`)
    .bind(crypto.randomUUID(),JSON.stringify(data.hosts),data.starts,data.ends,data.days,report,checksum,new Date().toISOString(),
      site.id,site.business_id,site.canonical_domain,generation,aliases);
}
export async function linkCloudflare(c:SiteContext,key:string,choice?:ZoneChoice){
  requireAccess(c.owner&&(!choice||c.admin));
  const {env,db,site,id,user,b}=c;
  if(choice&&await connection(db,id,provider))fail(409,'Already connected. Use the website settings to change this token.');
  const {access,data,aliases,epoch}=await collect(env,site,key,28,choice,choice);
  const generation=crypto.randomUUID();
  const config:Link={property:site.canonical_domain,hosts:data.hosts.join(', '),generation};
  const grant:Grant={key,zone:access.zone,account:access.account,generation};
  // Guard the entire transaction with a NOT NULL site id. In particular,
  // a concurrent disconnect must roll back the new credential as well.
  const writes=[
    db.prepare(`INSERT INTO site_connections(website_id,provider,state,public_config,last_sync)
      VALUES((SELECT w.id FROM operational_sites w JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
        JOIN businesses b ON b.id=w.business_id AND b.organization_id='webxni' AND b.status!='archived'
        LEFT JOIN site_inventory i ON i.website_id=w.id
        WHERE w.id=? AND w.business_id=? AND w.canonical_domain=? AND coalesce(i.aliases,'[]')=? AND ${zoneEpoch}=?
        AND EXISTS(SELECT 1 FROM studio_memberships m JOIN users u ON m.user_id=u.id AND u.status='active'
          WHERE m.user_id=? AND m.website_id IS NULL AND ((m.role='webxni_admin' AND m.business_id IS NULL)
          OR (? AND m.role='business_owner' AND m.business_id=w.business_id)))
        AND (? OR (? > unixepoch() AND NOT EXISTS(SELECT 1 FROM site_connections c
          WHERE c.website_id=w.id AND c.provider='cloudflare' AND c.state!='disconnected')))),
        'cloudflare','connected',?,CURRENT_TIMESTAMP)
      ON CONFLICT(website_id,provider) DO UPDATE SET public_config=excluded.public_config,state='connected',
        last_error=NULL,last_sync=excluded.last_sync,updated_at=CURRENT_TIMESTAMP`)
      .bind(id,b,site.canonical_domain,aliases,epoch,user,+!choice,+!choice,Math.floor((choice?.expires??0)/1000),JSON.stringify(config)),
    await saveCredential(env,id,provider,user,grant),
    await reportStatement(db,site,data,generation,aliases),
    audit(db,b,user,'cloudflare.connect','website',id,{hosts:data.hosts,period:data.days,browser:data.browser,portfolio:!!choice,daily:choice?.daily})
  ];
  if(choice?.daily){
    const kind='sync-cloudflare';
    writes.push(db.prepare(`INSERT INTO site_schedules(id,website_id,actor_id,kind,options_json,interval_hours,next_run)
      VALUES(?,?,?,?,?,24,unixepoch()+86400)
      ON CONFLICT(website_id,kind) DO UPDATE SET actor_id=excluded.actor_id,agent_id=NULL,options_json=excluded.options_json,
        interval_hours=24,enabled=1,next_run=excluded.next_run`)
      .bind(crypto.randomUUID(),id,user,kind,JSON.stringify({kind:'sync',provider,days:28})),
      audit(db,b,user,'schedule.create','website',id,{kind,interval:24}));
  }else if(choice){
    writes.push(db.prepare("UPDATE site_schedules SET enabled=0 WHERE website_id=? AND kind='sync-cloudflare'").bind(id));
  }
  try{await db.batch(writes);}
  catch{fail(409,'The site, permissions or connection changed during setup. Refresh the list and verify the website.');}
  return {daily:!!choice?.daily,empty:!data.edge,browser:data.browser};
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
    const {data,aliases}=await collect(env,site,grant.key,days,grant);
    const same=await connection<Link>(db,id,provider);
    if(same?.public_config!==row.public_config)fail(409,'Connection changed while synchronizing.');
    const result=await db.batch([
      await reportStatement(db,site,data,grant.generation,aliases),
      db.prepare(`UPDATE site_connections SET state='connected',last_sync=CURRENT_TIMESTAMP,last_error=NULL,updated_at=CURRENT_TIMESTAMP
        WHERE website_id=? AND provider='cloudflare' AND public_config=? AND state!='disconnected' AND changes()=1`).bind(id,row.public_config),
      audit(db,site.business_id,actor,'metrics.sync','website',id,{provider,days,starts:data.starts,ends:data.ends,browser:data.browser},actor==='scheduler'?'system':'user')]);
    if(!result[0].meta.changes)fail(409,'Website or connection changed. No report saved.');
    return edgeTotals(data);
  }catch(e){
    await db.prepare(`UPDATE site_connections SET state='error',last_error=?,updated_at=CURRENT_TIMESTAMP
      WHERE website_id=? AND provider='cloudflare' AND public_config=? AND state!='disconnected'`)
      .bind(providerMessage(e).slice(0,220),id,row.public_config).run();
    throw e;
  }
}
type Stored={origin:CloudReport['origin'];captured_at:string;report:string;checksum:string};
export async function latestCloudflare(db:D1Database,id:string,days:number,ends?:string,includeMinutes=false):Promise<CloudReport|null>{
  if(days!==7&&days!==28)return null;
  const target=await db.prepare(targetQuery).bind(id).first<Target>();
  if(!target)return null;
  const hosts=JSON.stringify(hostsFor(target));
  const row=await db.prepare(`SELECT r.origin,r.captured_at,r.report,r.checksum,r.starts,r.ends,${supportingFields} FROM cloudflare_reports r ${supportingJoin}
    WHERE r.website_id=? AND r.domain=? AND r.hosts=? AND r.period_days=? AND (? IS NULL OR r.ends=?) AND
    (r.origin='operator' OR EXISTS(SELECT 1 FROM site_connections c WHERE c.website_id=r.website_id
      AND c.provider='cloudflare' AND c.state!='disconnected' AND json_extract(c.public_config,'$.property')=r.domain))
    ORDER BY r.ends DESC,r.captured_at DESC LIMIT 1`)
    .bind(id,target.domain,hosts,days,ends??null,ends??null).first<Stored&SupportingRows&{starts:string;ends:string}>();
  if(!row||await digest(row.report)!==row.checksum)return null;
  const data=JSON.parse(row.report) as EdgeData;
  if(!data||data.days!==days||ends&&data.ends!==ends||data.starts!==row.starts||data.ends!==row.ends||JSON.stringify(data.hosts)!==hosts||
    data.routes&&(!Array.isArray(data.routes.pages)||data.routes.pages.some(p=>!p||typeof p.path!=='string')))return null;
  const root=data.routes?.pages.find(p=>p.path==='/');
  const verified=root?.serverErrors?await breakdown(row,data,root.requests,root.serverErrors):null;
  const windows=verified?.windows;
  // Do not expose unchecked extensions or raw minute groups to gateway callers.
  if(data.routes)delete data.routes.errorWindows;
  const report:CloudReport={...data,origin:row.origin,checksum:row.checksum,capturedAt:row.captured_at};
  delete report.errorWindows;delete report.errorSummary;
  if(windows){
    report.errorSummary=summarizeErrors(windows);
    if(includeMinutes)report.errorWindows=windows;
  }
  return report;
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
