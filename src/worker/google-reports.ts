import {publicPath} from '../shared/astro';
import {fail} from './policy';
import {bearer,remote} from './providers';
import {propertyMatches} from './google';
import {inScope,hostKey} from './public-site';
import type {Env} from './router';
import type {Metrics,Numbers} from './measurements';
const asNumber=(x:unknown)=>Number.isFinite(Number(x))?Number(x):0;
type Narrow={totalsOnly?:boolean;path?:string;query?:string};
const plain=(x:string)=>x.replace(/[\r\n\t]/g,' ').slice(0,170);
function pathFor(value:string,host:string) {
  try {const url=new URL(value);return inScope(url,host)?plain(url.pathname):null;}catch{return null;}
}
function safePath(value:string) {
  if(!value.startsWith('/'))return '/';
  return plain(value.split(/[?#]/)[0]);
}
type GscRow={keys?:string[];clicks:number;impressions:number;ctr:number;position:number};
const gscMetrics=(v?:GscRow)=>({clicks:asNumber(v?.clicks),impressions:asNumber(v?.impressions),ctr:asNumber(v?.ctr),position:asNumber(v?.position)});
export async function searchConsole(env:Env,host:string,property:string,token:string,period:{starts:string;ends:string},filter:Narrow={}):Promise<Metrics> {
  if(!propertyMatches(property,host))fail(409,'Search Console property mismatch');
  const url='https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(property)+'/searchAnalytics/query';
  const suffix=filter.path?publicPath.parse(filter.path)+'([?]|$)':'/';
  const get=async(dimensions:string[])=>remote<{rows?:GscRow[]}>(env,'Search Console',url,{method:'POST',headers:bearer(token),
    body:JSON.stringify({startDate:period.starts,endDate:period.ends,dimensions,type:'web',rowLimit:100,
      dimensionFilterGroups:[{filters:[{dimension:'page',operator:'includingRegex',
        expression:'^https://(www\\.)?'+hostKey(host).replace(/\./g,'\\.')+suffix},
        ...(filter.query?[{dimension:'query',operator:'equals',expression:filter.query}]:[])]}]})});
  const totals=await get([]);
  if(filter.totalsOnly)return {totals:totals.rows?.[0]?gscMetrics(totals.rows[0]):{},segments:[]};
  const breakdown=await get(['page','query','device','country']);
  const segments=(breakdown.rows??[]).flatMap(row=>{
    const path=pathFor(row.keys?.[0]??'',host);
    if(!path||filter.path&&path!==filter.path||filter.query&&row.keys?.[1]!==filter.query)return [];
    return [{path,query:plain(row.keys?.[1]??''),device:plain(row.keys?.[2]??''),country:plain(row.keys?.[3]??''),...gscMetrics(row)}];
  });
  return {totals:totals.rows?.[0]?gscMetrics(totals.rows[0]):{},segments};
}
type GaRow={dimensionValues?:{value:string}[];metricValues?:{value:string}[]};
const gaNames=['sessions','activeUsers','screenPageViews','engagedSessions','keyEvents'];
const gaMetrics=(row:GaRow):Numbers=>Object.fromEntries(gaNames.map((name,i)=>[name,asNumber(row.metricValues?.[i]?.value)]));
export async function analytics(env:Env,host:string,property:string,token:string,period:{starts:string;ends:string},filter:Narrow={}):Promise<Metrics>{
  if(!/^properties\/\d+$/.test(property))fail(409,'Analytics property mismatch');
  const url='https://analyticsdata.googleapis.com/v1beta/'+property+':runReport';
  const hostFilter={filter:{fieldName:'hostName',inListFilter:{values:[hostKey(host),'www.'+hostKey(host)],caseSensitive:false}}};
  const dimensionFilter=filter.path?{andGroup:{expressions:[hostFilter,
    {filter:{fieldName:'pagePath',stringFilter:{matchType:'EXACT',value:publicPath.parse(filter.path),caseSensitive:true}}}
  ]}}:hostFilter;
  const get=(dimensions:string[])=>remote<{rows?:GaRow[]}>(env,'Analytics Data',url,{method:'POST',headers:bearer(token),
    body:JSON.stringify({dateRanges:[{startDate:period.starts,endDate:period.ends}],metrics:gaNames.map(name=>({name})),
      dimensions:dimensions.map(name=>({name})),limit:'100',
      dimensionFilter})});
  const totals=await get([]);
  if(filter.totalsOnly)return {totals:totals.rows?.[0]?gaMetrics(totals.rows[0]):{},segments:[]};
  const detail=await get(['pagePath','deviceCategory','sessionDefaultChannelGroup']);
  return {totals:totals.rows?.[0]?gaMetrics(totals.rows[0]):{},segments:(detail.rows??[]).map(row=>({
    path:safePath(row.dimensionValues?.[0]?.value??'/'),device:plain(row.dimensionValues?.[1]?.value??''),
    channel:plain(row.dimensionValues?.[2]?.value??''),...gaMetrics(row)}))};
}
