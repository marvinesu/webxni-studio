import {claritySnapshots} from './clarity-review';
import {changeComparison,startBaseline} from './impact';
import {publicPath} from '../shared/astro';
import {allowedAuditPath,knownPage} from './lab';
import {searchConsole,analytics} from './google-reports';
import {checkRoute,routeChecks} from './route-check';
import {postReview} from './public-posts';
import {latestCloudflare,matchTraffic,refreshCloudflare} from './cloudflare';
import {digests} from './digests';
import {z} from 'zod';
import {audit, digest, fail, rate, requireAccess, respond, readBody} from './policy';
import {bearer, connection, connectionError, remote} from './providers';
import {checkStreams,googleToken} from './google';
import {credential} from './vault';
import type {SiteContext, Site} from './sites';
import type {Env} from './router';
import {network} from './sites';
import {inScope} from './public-site';

export type Channel='ga4'|'gsc'|'clarity';
export type ChannelConfig={accountId?:string;property:string;streamHash?:string};
export type Numbers=Record<string,number>;
export type Metrics={totals:Numbers;segments:Record<string,string|number>[]};
const day=86_400_000;
const stamp=(d:number)=>new Date(d).toISOString().slice(0,10);
const plain=(x:string)=>x.replace(/[\r\n\t]/g,' ').slice(0,170);
export const rangeFor=(provider:Channel,days:number,now=Date.now())=>{
  if(provider==='clarity') {
    if(![1,2,3].includes(days))fail(400,'Clarity supports the last 24, 48 or 72 hours');
    const end=Math.floor(now/3_600_000)*3_600_000;
    return {starts:new Date(end-days*day).toISOString(),ends:new Date(end).toISOString()};
  }
  if(![7,28,90].includes(days))fail(400,'Choose 7, 28 or 90 days');
  const last=now-(provider==='gsc'?3:1)*day;
  return {starts:stamp(last-(days-1)*day),ends:stamp(last)};
};
function pathFor(value:string,host:string) {
  try {const url=new URL(value);return inScope(url,host)?plain(url.pathname):null;}catch{return null;}
}
// Keep only numeric aggregate fields. URLs are stripped of query strings and
// fragments. Sessions broken down by URL overlap, so never add those totals.
export function clarityMetrics(body:unknown,host:string):Metrics {
  const result=z.array(z.object({metricName:z.string().max(80),information:z.array(z.record(z.string(),z.unknown())).max(1000)})).max(70).safeParse(body);
  if(!result.success)fail(502,'Unexpected Clarity export format');
  const segments:Metrics['segments']=[];
  const signals=new Set<string>();
  for(const metric of result.data){
    if(!/^[ a-z0-9_-]+$/i.test(metric.metricName)) continue;
    for(const info of metric.information){
      const path=pathFor(String(info.Url??info.URL??info.url??info.pageUrl??''),host);
      if(!path) continue;
      const values:Numbers={};
      for(const [key,value] of Object.entries(info)){
        if(!/^[A-Za-z][a-zA-Z0-9_]{0,60}$/.test(key)||!/count|percentage|time|depth|session|duration|total|average|rate|scroll|^value$/i.test(key)) continue;
        if((typeof value==='number'||typeof value==='string'&&value.trim())&&Number.isFinite(Number(value)))values[key]=Number(value);
      }
      if(!Object.keys(values).length)continue;
      signals.add(path);
      if(segments.length<300)segments.push({metric:metric.metricName,path,device:plain(String(info.Device??info.device??'')),...values});
    }
  }
  if(!signals.size&&result.data.some(row=>row.information.length))fail(409,'The export has no matching website URL. Verify the Clarity project.');
  return {totals:signals.size?{observedPaths:signals.size}:{},segments};
}
export async function clarity(env:Env,site:Site,key:string,days:number):Promise<Metrics>{
  rangeFor('clarity',days);
  const url='https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays='+days+'&dimension1=URL&dimension2=Device';
  await rate(env.WEBXNI_DB!,'clarity:'+await digest(key),10,86400);
  const response=await remote(env,'Clarity Data Export',url,{headers:bearer(key)},4_000_000);
  return clarityMetrics(response,site.canonical_domain);
}
export function insertMeasurements(db:D1Database,id:string,provider:Channel,property:string,days:number,
  period:{starts:string;ends:string},values:Metrics,expected?:{site:Site;config:string}) {
  // A sync can outlive a disconnect, a change of domain or a pause. Resolve
  // a stale identity to NULL inside the transaction so no row can be saved.
  const subject=expected?`(SELECT w.id FROM operational_sites w JOIN site_permissions p ON p.website_id=w.id
     AND p.authorized_host=w.canonical_domain JOIN site_connections c ON c.website_id=w.id AND c.provider=?
     AND c.state!='disconnected' AND c.public_config=? WHERE w.id=? AND w.business_id=? AND w.canonical_domain=?)`:'?';
  const binding=expected?[provider,expected.config,id,expected.site.business_id,expected.site.canonical_domain]:[id];
  return db.prepare(`INSERT INTO measurement_history(id,website_id,provider,property,period_days,starts,ends,totals,segments)
     VALUES(?,${subject},?,?,?,?,?,?,?) ON CONFLICT(website_id,provider,property,period_days,starts,ends)
     DO UPDATE SET totals=excluded.totals,segments=excluded.segments,sync_time=CURRENT_TIMESTAMP`)
    .bind(crypto.randomUUID(),...binding,provider,property,days,period.starts,period.ends,JSON.stringify(values.totals),JSON.stringify(values.segments));
}
export async function synchronize(env:Env,site:Site,provider:Channel|'cloudflare',days:number,actor:string,now=Date.now()) {
  network(site);
  if(provider==='cloudflare')return refreshCloudflare(env,site,days,actor);
  const db=env.WEBXNI_DB!,period=rangeFor(provider,days,now);
  const row=await connection<ChannelConfig>(db,site.id,provider);
  if(!row)fail(409,'Connect '+provider+' first');
  const {property,accountId}=row.config;
  await rate(db,'sync:'+site.id+':'+provider,10,600);
  try {
    let data:Metrics;
    if(provider==='clarity') {
      const key=await credential<string>(env,site.id,'clarity');
      if(!key) fail(409,'Reconnect Clarity');
      data=await clarity(env,site,key,days);
    } else {
      if(!accountId)fail(409,'Reconnect Google');
      const token=await googleToken(env,accountId,site);
      if(provider==='ga4')await checkStreams(env,bearer(token),property,site,row.config.streamHash);
      data=await (provider==='gsc'?searchConsole:analytics)(env,site.canonical_domain,property,token,period);
    }
    const current=await connection<ChannelConfig>(db,site.id,provider);
    if(!current||current.public_config!==row.public_config)fail(409,'Property changed during synchronization');
    try{await db.batch([insertMeasurements(db,site.id,provider,property,days,period,data,{site,config:row.public_config}),
      db.prepare(`UPDATE site_connections SET state='connected',last_error=NULL,last_sync=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP
        WHERE website_id=? AND provider=? AND public_config=? AND state!='disconnected'`).bind(site.id,provider,row.public_config),
      audit(db,site.business_id,actor,'metrics.sync','website',site.id,{provider,days,...period,rows:data.segments.length},actor==='scheduler'?'system':'user')]);}
    catch{
      const fresh=await connection<ChannelConfig>(db,site.id,provider);
      if(fresh?.public_config!==row.public_config)fail(409,'Property changed during synchronization');
      fail(503,'Report was not saved. Check the active website, domain and provider before refreshing.');
    }
    return data.totals;
  } catch(e){await connectionError(db,site.id,provider,e,row.public_config);throw e;}
}
interface MeasurementRow{provider:Channel;property:string;starts:string;ends:string;totals:string;segments:string;sync_time:string;period_days:number}
export async function snapshots(db:D1Database,id:string,days:number,detail=true) {
  if(![7,28,90].includes(days))fail(400,'Choose a supported period');
  const rows=await db.prepare(`SELECT m.* FROM measurement_history m JOIN site_connections c ON c.website_id=m.website_id AND c.provider=m.provider
    WHERE m.website_id=? AND (m.period_days=? OR m.provider='clarity') AND c.state!='disconnected'
    AND m.property=json_extract(c.public_config,'$.property')
    AND m.id=(SELECT y.id FROM measurement_history y WHERE y.website_id=m.website_id AND y.provider=m.provider AND y.property=m.property
      AND (y.period_days=? OR y.provider='clarity') ORDER BY y.ends DESC,y.sync_time DESC,y.rowid DESC LIMIT 1)`)
    .bind(id,days,days).all<MeasurementRow>();
  const leads=await db.prepare(`SELECT count(*) total,sum(CASE WHEN status='won' THEN 1 ELSE 0 END) won FROM leads
    WHERE website_id=? AND status!='spam' AND created_at>=datetime('now',?)`).bind(id,'-'+days+' days').first<{total:number;won:number}>();
  return {days,leads:{total:leads?.total??0,won:leads?.won??0},channels:rows.results.map(r=>({
    provider:r.provider,property:r.property,starts:r.starts,ends:r.ends,syncTime:r.sync_time,days:r.period_days,
    totals:JSON.parse(r.totals) as Numbers,segments:detail?JSON.parse(r.segments) as Metrics['segments']:[]}))};
}
export async function measurementRoute(c:SiteContext) {
  const {request,db,id,user,site}=c;
  if(request.method==='POST'){
    const input=z.discriminatedUnion('action',[
      z.object({action:z.literal('check-route'),path:publicPath}).strict(),
      z.object({action:z.literal('sync'),provider:z.enum(['gsc','ga4','clarity','cloudflare']),days:z.number().int()}),
      z.object({action:z.literal('baseline'),title:z.string().trim().min(2).max(140),days:z.number().int(),path:publicPath.optional()}),
      z.object({action:z.enum(['retry','stop']),id:z.string().min(1).max(100)}),
    ]).parse(await readBody(request));
    if(input.action==='check-route')return respond(await checkRoute(c,input.path));
    requireAccess(c.owner);
    if(input.action==='sync')return respond({totals:await synchronize(c.env,site,input.provider,input.days,user)});
    if(input.action!=='baseline'){await changeComparison(c,input.action,input.id);return respond({ok:true});}
    if(input.path)await knownPage(db,id,allowedAuditPath(input.path));
    await rate(db,'baseline:'+id,10,3600);
    const record=await startBaseline(db,site,input.title,input.days,undefined,input.path);
    await audit(db,c.b,user,'metrics.baseline','website',id,{record}).run();
    return respond({id:record},201);
  }
  const days=Number(c.url.searchParams.get('days')??28);
  const baselines=await db.prepare(`SELECT * FROM measurement_baselines WHERE website_id=? ORDER BY created_at DESC LIMIT 15`)
    .bind(id).all<{id:string;title:string;before_json:string;after_json:string|null;created_at:string;due_on:string;measured_at:string|null;attempts:number;retry_at:number;message:string|null;stopped_at:string|null;revision_id:string|null}>();
  const comparisons=baselines.results.map(x=>({id:x.id,title:x.title,createdAt:x.created_at,dueOn:x.due_on,
    attempts:x.attempts,retryAt:x.retry_at,stoppedAt:x.stopped_at,message:x.message,revision:x.revision_id,
    measuredAt:x.measured_at,before:JSON.parse(x.before_json),after:x.after_json&&JSON.parse(x.after_json)}));
  await matchTraffic(db,id,comparisons.flatMap(r=>[r.before,r.after]));
  return respond({...await snapshots(db,id,days),posts:await postReview(db,site),cloudflare:await latestCloudflare(db,id,days,undefined,!c.session.service&&(c.owner||c.edit)),checks:await routeChecks(db,site),
    claritySnapshots:await claritySnapshots(db,id),imports:await digests(db,id),baselines:comparisons});
}
