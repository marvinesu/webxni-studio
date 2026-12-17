import {z} from 'zod';
import {publicTaskPath} from './lab';
import type {EdgeDaily,EdgeTraffic,EdgeData,Vitals,PageTraffic,RouteActivity} from '../shared/cloudflare';
import type {Env} from './router';
import {bearer,remote} from './providers';
import {publicDomain} from './public-site';
import {fail} from './policy';

const base='https://api.cloudflare.com/client/v4';
const day=86_400_000;
const id=z.string().regex(/^[0-9a-f]{32}$/);
const numeric=z.number().finite().min(0).max(Number.MAX_SAFE_INTEGER);
const average=z.object({sampleInterval:z.number().finite().positive()});
const edge=z.object({
  dimensions:z.object({date:z.iso.date(),clientRequestHTTPHost:z.string(),edgeResponseStatus:z.number().int().min(0).max(999)}),
  count:numeric,avg:average,sum:z.object({visits:numeric,edgeResponseBytes:numeric})
});
const browser=z.object({dimensions:z.object({date:z.iso.date(),requestHost:z.string()}),avg:average,count:numeric});
const vitals=browser.extend({sum:z.object({
  lcpGood:numeric,lcpNeedsImprovement:numeric,lcpPoor:numeric,inpGood:numeric,inpNeedsImprovement:numeric,inpPoor:numeric,
  clsGood:numeric,clsNeedsImprovement:numeric,clsPoor:numeric
})});
const zoneReport=z.object({data:z.object({viewer:z.object({zones:z.array(z.object({
  httpRequestsAdaptiveGroups:z.array(edge).max(3999)
})).length(1)})})});
const accountReport=z.object({data:z.object({viewer:z.object({accounts:z.array(z.object({
  rumPageloadEventsAdaptiveGroups:z.array(browser).max(99),rumWebVitalsEventsAdaptiveGroups:z.array(vitals).max(99)
})).length(1)})})});
const zone=z.object({id,name:z.string().max(253),status:z.literal('active'),account:z.object({id})});
const access=z.object({success:z.literal(true),result:z.array(zone).length(1)});
const pageSchema=z.object({success:z.literal(true),result:z.array(zone).max(50),
  result_info:z.object({page:z.number().int(),total_pages:z.number().int().min(0)})});
// The portfolio uses only these four fields. The raw Cloudflare response
// (including account details for unrelated zones) never leaves this helper.
export async function activeZones(env:Env,key:string){
  const zones:z.infer<typeof zone>[]=[];
  for(let page=1;page<=10;page++){
    const url=base+'/zones?status=active&per_page=50&page='+page;
    const result=pageSchema.safeParse(await remote(env,'Cloudflare zones',url,{headers:bearer(key)},500000));
    if(!result.success||result.data.result_info.page!==page)fail(502,'Unexpected Cloudflare zone list. Check this token or use individual website settings.');
    zones.push(...result.data.result);
    if(result.data.result_info.total_pages<=page)return {zones,truncated:false};
  }
  return {zones,truncated:true};
}
type Prepared={key:string;account:string;zone:string;domain:string;hosts:string[]};
export function scopeHosts(domain:string,aliases:string[]){
  if(!publicDomain(domain)||domain!==domain.toLowerCase())fail(409,'Verify the exact domain first.');
  // Never query an entire zone or unrelated aliases. A www alias must
  // already be in this website's verified inventory.
  const www=domain.startsWith('www.')?domain.slice(4):'www.'+domain;
  return aliases.includes(www)?[domain,www]:[domain];
}
export function zoneNames(domain:string){
  const names=domain.split('.');
  // The root zone is also required for a registered subdomain. No parent
  // traffic is selected, and only known com/org suffixes are expanded.
  const candidates=[domain];
  if(names.length>2&&['com','org'].includes(names.at(-1)!))candidates.push(names.slice(-2).join('.'));
  return candidates;
}
export async function readZone(env:Env,key:string,domain:string,aliases:string[]){
  const hosts=scopeHosts(domain,aliases);
  for(const name of zoneNames(domain)){
    const data=await remote(env,'Cloudflare zone',base+'/zones?name='+encodeURIComponent(name),{headers:bearer(key)},180000);
    const response=access.safeParse(data);
    if(!response.success||response.data.result[0].name!==name)continue;
    const row=response.data.result[0];
    return {key,domain,hosts,zone:row.id,account:row.account.id};
  }
  fail(409,'No matching active zone. Verify this domain and the token’s Zone Read permission.');
}
export function edgeDates(days:number,now=Date.now()){
  if(days!==7&&days!==28)fail(400,'Cloudflare supports 7 or 28 full UTC days in Studio.');
  return {days,starts:new Date(now-days*day).toISOString().slice(0,10),ends:new Date(now-day).toISOString().slice(0,10)};
}
const edgeQuery=`query Edge($id:String!, $hosts:[String!]!, $start:Time!, $end:Time!){
  viewer {zones(filter:{zoneTag:$id}) {
    httpRequestsAdaptiveGroups(limit:4000,filter:{clientRequestHTTPHost_in:$hosts,requestSource:"eyeball",datetime_geq:$start,datetime_lt:$end}){
      dimensions{clientRequestHTTPHost date edgeResponseStatus} count avg{sampleInterval} sum{visits edgeResponseBytes}
    }
  }}
}`;
const browserQuery=`query Browser($id:String!, $hosts:[String!]!, $start:Time!, $end:Time!){
  viewer {accounts(filter:{accountTag:$id}) {
    rumPageloadEventsAdaptiveGroups(limit:100,filter:{requestHost_in:$hosts,datetime_geq:$start,datetime_lt:$end}){
      dimensions{requestHost date} count avg{sampleInterval}
    }
    rumWebVitalsEventsAdaptiveGroups(limit:100,filter:{requestHost_in:$hosts,datetime_geq:$start,datetime_lt:$end}){
      dimensions{requestHost date} count avg{sampleInterval}
      sum{lcpGood lcpNeedsImprovement lcpPoor clsGood clsNeedsImprovement clsPoor inpGood inpNeedsImprovement inpPoor}
    }
  }}
}`;
function sum<T extends EdgeTraffic|Vitals>(a:T|undefined,b:T):T{
  if(!a)return {...b};
  const result=Object.fromEntries(Object.entries(b).map(([k,v])=>[k,(a as Record<string,number>)[k]+v]));
  if(Object.values(result).some(n=>!Number.isFinite(n)||n>Number.MAX_SAFE_INTEGER))fail(502,'Cloudflare total outside reporting range.');
  return result as T;
}
export async function cloudflareData(env:Env,scope:Prepared,days:number,now=Date.now()):Promise<EdgeData>{
  const period=edgeDates(days,now),start=period.starts+'T00:00:00Z',end=new Date(now).toISOString().slice(0,10)+'T00:00:00Z';
  const {hosts}=scope;
  if(JSON.stringify(hosts)!==JSON.stringify(scopeHosts(scope.domain,hosts)))fail(409,'Recheck the reporting domains.');
  async function send(query:string,id:string){
    const body=JSON.stringify({query,variables:{id,hosts,start,end}});
    const response=await remote<{errors?:unknown[]}>(env,'Cloudflare Analytics',base+'/graphql',
      {method:'POST',headers:bearer(scope.key),body},1_800_000);
    if(!response||response.errors?.length)fail(502,'Cloudflare declined the analytics query. Check read permissions and reporting limits.');
    return response;
  }
  const series=new Map<string,EdgeDaily>();
  function row(host:string,date:string){
    if(!hosts.includes(host)||date<period.starts||date>period.ends)fail(502,'Cloudflare returned observations outside this site or period.');
    if(!series.has(date))series.set(date,{date});
    return series.get(date)!;
  }
  const out:EdgeData={...period,hosts,daily:[],browser:'unavailable',browserSampled:false,edgeSampled:false};
  const result=zoneReport.safeParse(await send(edgeQuery,scope.zone));
  if(!result.success)fail(502,'Incomplete Cloudflare response. No report saved.');
  for(const r of result.data.data.viewer.zones[0].httpRequestsAdaptiveGroups){
    const {date,edgeResponseStatus:status,clientRequestHTTPHost:host}=r.dimensions;
    const d=row(host,date);
    const item={requests:r.count,bytes:r.sum.edgeResponseBytes,visits:r.sum.visits,
      notFound:status===404?r.count:0,clientErrors:status>=400&&status<500?r.count:0,serverErrors:status>=500&&status<600?r.count:0};
    d.edge=sum(d.edge,item);out.edge=sum(out.edge,item);
    if(r.avg.sampleInterval>1)out.edgeSampled=true;
  }
  // Real user monitoring has separate account permissions. A denied or
  // missing browser dataset must never turn into an apparent zero.
  const response=await send(browserQuery,scope.account).catch(()=>null);
  if(response){
    const parsed=accountReport.safeParse(response);
    if(!parsed.success)fail(502,'Incomplete Cloudflare browser response. No report saved.');
    const account=parsed.data.data.viewer.accounts[0];
    out.browser='empty';
    for(const r of account.rumPageloadEventsAdaptiveGroups){
      const d=row(r.dimensions.requestHost,r.dimensions.date);
      d.pageLoads=(d.pageLoads??0)+r.count;out.pageLoads=(out.pageLoads??0)+r.count;
      if(r.avg.sampleInterval>1)out.browserSampled=true;
      out.browser='reported';
    }
    for(const r of account.rumWebVitalsEventsAdaptiveGroups){
      const d=row(r.dimensions.requestHost,r.dimensions.date);
      d.vitals=sum(d.vitals,r.sum);out.vitals=sum(out.vitals,r.sum);
      if(r.avg.sampleInterval>1)out.browserSampled=true;
      out.browser='reported';
    }
  }
  out.daily=[...series.values()].sort((a,b)=>a.date.localeCompare(b.date));
  return out;
}

const pathsQuery=`query Pages($id:String!, $hosts:[String!]!, $paths:[String!]!, $start:Time!, $end:Time!){
  viewer {zones(filter:{zoneTag:$id}) {
    httpRequestsAdaptiveGroups(limit:4000,filter:{clientRequestHTTPHost_in:$hosts,clientRequestPath_in:$paths,
      requestSource:"eyeball",datetime_geq:$start,datetime_lt:$end}){
      dimensions{clientRequestHTTPHost clientRequestPath edgeResponseStatus} count avg{sampleInterval} sum{visits}
    }
  }}
}`;
export function pagePaths(known:string[]){
  return [...new Set(['/',...known.filter(p=>typeof p==='string'&&publicTaskPath(p))])].slice(0,100);
}
const pageReport=z.object({data:z.object({viewer:z.object({zones:z.array(z.object({
  httpRequestsAdaptiveGroups:z.array(edge.extend({dimensions:edge.shape.dimensions.omit({date:true})
    .extend({clientRequestPath:z.string()}),sum:z.object({visits:numeric})})).max(3999)
})).length(1)})})});

// The calling code supplies a reviewed discovery inventory. Never ask for
// unknown request paths, IPs, query strings, referrers or visitor identity.
export async function routeCounts(env:Env,scope:Prepared,days:number,known:string[],now=Date.now()):Promise<PageTraffic|null>{
  const period=edgeDates(days,now);
  const paths=pagePaths(known),hosts=scope.hosts;
  if(JSON.stringify(hosts)!==JSON.stringify(scopeHosts(scope.domain,hosts)))fail(409,'Recheck the reporting domains.');
  const variables={id:scope.zone,hosts,paths,start:period.starts+'T00:00:00Z',end:new Date(now).toISOString().slice(0,10)+'T00:00:00Z'};
  const response=await remote<{errors?:unknown[]}>(env,'Cloudflare pages',base+'/graphql',
    {method:'POST',headers:bearer(scope.key),body:JSON.stringify({query:pathsQuery,variables})},1_800_000).catch(()=>null);
  if(!response||response.errors?.length)return null;
  const result=pageReport.safeParse(response);
  if(!result.success)fail(502,'Cloudflare returned an incomplete page report.');
  const records=new Map<string,RouteActivity>();
  const homeErrors:Record<string,number>={};
  let sampled=false;
  for(const row of result.data.data.viewer.zones[0].httpRequestsAdaptiveGroups){
    const {clientRequestHTTPHost:host,clientRequestPath:path,edgeResponseStatus:status}=row.dimensions;
    if(!hosts.includes(host)||!paths.includes(path))fail(502,'A reported route does not belong to this website selection.');
    const r=records.get(path)??{path,requests:0,visits:0,ok:0,notFound:0,serverErrors:0};
    r.requests+=row.count;r.visits+=row.sum.visits;
    if(status>=200&&status<300)r.ok+=row.count;
    if(status===404)r.notFound+=row.count;
    if(status>=500&&status<600){
      r.serverErrors+=row.count;
      if(path==='/')homeErrors[status]=(homeErrors[status]??0)+row.count;
    }
    if(row.avg.sampleInterval>1)sampled=true;
    records.set(path,r);
  }
  return {sampled,checked:paths.length,...(Object.keys(homeErrors).length?{homeErrors}:{}),pages:[...records.values()].sort((a,b)=>b.visits-a.visits||b.requests-a.requests||a.path.localeCompare(b.path))};
}
