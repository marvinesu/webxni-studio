import {digests} from './digests';
import {z} from 'zod';
import {audit, digest, fail, rate, requireAccess, respond, readBody} from './policy';
import {bearer, connect, connection, connectionError, remote} from './providers';
import {googleToken, propertyMatches} from './google';
import {credential} from './vault';
import type {SiteContext, Site} from './sites';
import type {Env} from './router';
import {network} from './sites';
import {hostKey, inScope} from './public-site';

export type Channel='ga4'|'gsc'|'clarity';
export type ChannelConfig={accountId?:string;property:string};
export type Numbers=Record<string,number>;
export type Metrics={totals:Numbers;segments:Record<string,string|number>[]};
const asNumber=(x:unknown)=>Number.isFinite(Number(x))?Number(x):0;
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
function safePath(value:string) {
  if(!value.startsWith('/'))return '/';
  return plain(value.split(/[?#]/)[0]);
}
type GscRow={keys?:string[];clicks:number;impressions:number;ctr:number;position:number};
const gscMetrics=(v?:GscRow)=>({clicks:asNumber(v?.clicks),impressions:asNumber(v?.impressions),ctr:asNumber(v?.ctr),position:asNumber(v?.position)});
async function searchConsole(env:Env,host:string,property:string,token:string,period:{starts:string;ends:string}):Promise<Metrics> {
  if(!propertyMatches(property,host))fail(409,'Search Console property mismatch');
  const url='https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(property)+'/searchAnalytics/query';
  const get=async(dimensions:string[])=>remote<{rows?:GscRow[]}>(env,'Search Console',url,{method:'POST',headers:bearer(token),
    body:JSON.stringify({startDate:period.starts,endDate:period.ends,dimensions,type:'web',rowLimit:100,
      dimensionFilterGroups:[{filters:[{dimension:'page',operator:'includingRegex',
        expression:'^https://(www\\.)?'+hostKey(host).replace(/\./g,'\\.')+'/'}]}]})});
  const totals=await get([]);
  const breakdown=await get(['page','query','device','country']);
  const segments=(breakdown.rows??[]).flatMap(row=>{
    const path=pathFor(row.keys?.[0]??'',host);
    if(!path)return [];
    return [{path,query:plain(row.keys?.[1]??''),device:plain(row.keys?.[2]??''),country:plain(row.keys?.[3]??''),...gscMetrics(row)}];
  });
  return {totals:totals.rows?.[0]?gscMetrics(totals.rows[0]):{},segments};
}
type GaRow={dimensionValues?:{value:string}[];metricValues?:{value:string}[]};
const gaNames=['sessions','activeUsers','screenPageViews','engagedSessions','keyEvents'];
const gaMetrics=(row:GaRow):Numbers=>Object.fromEntries(gaNames.map((name,i)=>[name,asNumber(row.metricValues?.[i]?.value)]));
async function analytics(env:Env,host:string,property:string,token:string,period:{starts:string;ends:string}):Promise<Metrics>{
  if(!/^properties\/\d+$/.test(property))fail(409,'Analytics property mismatch');
  const url='https://analyticsdata.googleapis.com/v1beta/'+property+':runReport';
  const get=(dimensions:string[])=>remote<{rows?:GaRow[]}>(env,'Analytics Data',url,{method:'POST',headers:bearer(token),
    body:JSON.stringify({dateRanges:[{startDate:period.starts,endDate:period.ends}],metrics:gaNames.map(name=>({name})),
      dimensions:dimensions.map(name=>({name})),limit:'100',
      dimensionFilter:{filter:{fieldName:'hostName',inListFilter:{values:[hostKey(host),'www.'+hostKey(host)],caseSensitive:false}}}})});
  const totals=await get([]);
  const detail=await get(['pagePath','deviceCategory','sessionDefaultChannelGroup']);
  return {totals:totals.rows?.[0]?gaMetrics(totals.rows[0]):{},segments:(detail.rows??[]).map(row=>({
    path:safePath(row.dimensionValues?.[0]?.value??'/'),device:plain(row.dimensionValues?.[1]?.value??''),
    channel:plain(row.dimensionValues?.[2]?.value??''),...gaMetrics(row)}))};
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
  period:{starts:string;ends:string},values:Metrics) {
  return db.prepare(`INSERT INTO measurement_history(id,website_id,provider,property,period_days,starts,ends,totals,segments)
     VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(website_id,provider,property,period_days,starts,ends)
     DO UPDATE SET totals=excluded.totals,segments=excluded.segments,sync_time=CURRENT_TIMESTAMP`)
    .bind(crypto.randomUUID(),id,provider,property,days,period.starts,period.ends,JSON.stringify(values.totals),JSON.stringify(values.segments));
}
export async function synchronize(env:Env,site:Site,provider:Channel,days:number,actor:string,now=Date.now()) {
  network(site);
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
      data=await (provider==='gsc'?searchConsole:analytics)(env,site.canonical_domain,property,token,period);
    }
    const current=await connection<ChannelConfig>(db,site.id,provider);
    if(!current||current.public_config!==row.public_config)fail(409,'Property changed during synchronization');
    await db.batch([insertMeasurements(db,site.id,provider,property,days,period,data),
      connect(db,site.id,provider,'connected',row.config,true),
      audit(db,site.business_id,actor,'metrics.sync','website',site.id,{provider,days,...period,rows:data.segments.length},actor==='scheduler'?'system':'user')]);
    return data.totals;
  } catch(e){await connectionError(db,site.id,provider,e);throw e;}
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
export async function startBaseline(db:D1Database,site:Site,title:string,days:number,revision?:string) {
  const before=await snapshots(db,site.id,days,false);
  const id=crypto.randomUUID();
  await db.prepare(`INSERT INTO measurement_baselines(id,website_id,title,revision_id,period_days,before_json,due_on)
    VALUES(?,?,?,?,?,?,date('now',?))`).bind(id,site.id,title,revision??null,days,JSON.stringify(before),'+'+(days+3)+' days').run();
  return id;
}
export async function closeBaselines(db:D1Database){
  const due=await db.prepare(`SELECT id,website_id,period_days,created_at,before_json FROM measurement_baselines WHERE due_on<=date('now') AND measured_at IS NULL
    AND website_id IN (SELECT id FROM operational_sites) ORDER BY due_on LIMIT 12`)
    .all<{id:string;website_id:string;period_days:number;created_at:string;before_json:string}>();
  for(const row of due.results){
    const after=await snapshots(db,row.website_id,row.period_days,false);
    const before=JSON.parse(row.before_json) as typeof after;
    after.channels=after.channels.filter(x=>x.starts.slice(0,10)>row.created_at.slice(0,10)&&before.channels.some(y=>x.provider===y.provider&&x.property===y.property&&x.days===y.days));
    if(before.channels.some(x=>!after.channels.some(y=>x.provider===y.provider)))continue;
    await db.prepare('UPDATE measurement_baselines SET after_json=?,measured_at=CURRENT_TIMESTAMP WHERE id=? AND measured_at IS NULL')
      .bind(JSON.stringify(after),row.id).run();
  }
}
export async function measurementRoute(c:SiteContext) {
  const {request,db,id,user,site}=c;
  if(request.method==='POST'){
    requireAccess(c.owner);
    const input=z.discriminatedUnion('action',[
      z.object({action:z.literal('sync'),provider:z.enum(['gsc','ga4','clarity']),days:z.number().int()}),
      z.object({action:z.literal('baseline'),title:z.string().trim().min(2).max(140),days:z.number().int()}),
    ]).parse(await readBody(request));
    if(input.action==='sync')return respond({totals:await synchronize(c.env,site,input.provider,input.days,user)});
    await rate(db,'baseline:'+id,10,3600);
    const record=await startBaseline(db,site,input.title,input.days);
    await audit(db,c.b,user,'metrics.baseline','website',id,{record}).run();
    return respond({id:record},201);
  }
  const days=Number(c.url.searchParams.get('days')??28);
  const baselines=await db.prepare(`SELECT * FROM measurement_baselines WHERE website_id=? ORDER BY created_at DESC LIMIT 15`)
    .bind(id).all<{id:string;title:string;before_json:string;after_json:string|null;created_at:string;due_on:string;measured_at:string|null}>();
  return respond({...await snapshots(db,id,days),imports:await digests(db,id),baselines:baselines.results.map(x=>({id:x.id,title:x.title,createdAt:x.created_at,dueOn:x.due_on,
    measuredAt:x.measured_at,before:JSON.parse(x.before_json),after:x.after_json&&JSON.parse(x.after_json)}))});
}
