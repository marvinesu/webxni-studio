import {z} from 'zod';
import {methods,type ErrorMinute,type ErrorWindows} from '../shared/home-errors';
import type {EdgeData} from '../shared/cloudflare';
import type {Env} from './router';
import {bearer,remote} from './providers';
import {digest} from './policy';
import {publicDomain} from './public-site';
import {scopeHosts} from './cloudflare-data';

const count=z.number().int().nonnegative().safe();
const status=z.number().int().min(500).max(599);
const minute=z.iso.datetime().regex(/T[0-2]\d:[0-5]\d:00Z$/);
const hosts=z.array(z.string().max(253).refine(publicDomain)).min(1).max(2);
const item=z.object({host:z.string().max(253),utc:minute,method:z.enum(methods),status,
  origin:z.number().int().min(100).max(599).nullable(),count:count.positive()}).strict();
const record=z.object({starts:z.iso.date(),ends:z.iso.date(),hosts,requests:count.positive(),serverErrors:count.positive(),
  observedAt:z.iso.datetime(),sampled:z.boolean(),minutes:z.array(item).min(1).max(1120)}).strict();
const codes=z.record(z.string().regex(/^5[0-9]{2}$/),count);
const statusData=z.object({requests:count,serverErrors:count,starts:z.iso.date(),ends:z.iso.date(),hosts,
  codes,days:z.record(z.iso.date(),count).optional()}).strict();

type Period=Pick<EdgeData,'days'|'hosts'|'starts'|'ends'>;
type Source=Period&{requests:number;serverErrors:number;codes:Record<string,number>;byDay?:Record<string,number>};
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const equalCounts=(a:Record<string,number>,b:Record<string,number>)=>
  Object.keys(a).length===Object.keys(b).length&&Object.entries(a).every(([k,v])=>v===b[k]);
function json(text:string){
  try{return JSON.parse(text) as unknown;}catch{return null;}
}
function complete(period:Period){
  return period.days===7&&z.iso.date().safeParse(period.starts).success&&z.iso.date().safeParse(period.ends).success&&
    Date.parse(period.ends)-Date.parse(period.starts)===6*86400000&&hosts.safeParse(period.hosts).success&&
    period.hosts[0]===period.hosts[0].toLowerCase()&&same(period.hosts,scopeHosts(period.hosts[0],period.hosts));
}

export function validateWindows(input:unknown,s:Source):ErrorWindows|undefined{
  if(!complete(s)||s.serverErrors>s.requests)return;
  const result=record.safeParse(input);
  if(!result.success)return;
  const d=result.data;
  if(!same(s.hosts,d.hosts)||s.starts!==d.starts||s.ends!==d.ends||s.requests!==d.requests||s.serverErrors!==d.serverErrors||
     d.observedAt.slice(0,10)<=d.ends||Date.parse(d.observedAt)>Date.now()+300000||JSON.stringify(d).length>240000)return;
  const seen=new Set<string>();
  const daily:Record<string,number>={},totals:Record<string,number>={};
  let sum=0;
  for(const m of d.minutes){
    const key=[m.host,m.utc,m.status,m.origin,m.method].join('|');
    const day=m.utc.slice(0,10);
    if(seen.has(key)||!s.hosts.includes(m.host)||day<s.starts||day>s.ends)return;
    seen.add(key);
    sum+=m.count;daily[day]=(daily[day]||0)+m.count;totals[m.status]=(totals[m.status]||0)+m.count;
  }
  if(!Number.isSafeInteger(sum)||sum!==s.serverErrors||!equalCounts(totals,s.codes)||s.byDay&&!equalCounts(daily,s.byDay))return;
  d.minutes.sort((a,b)=>a.utc.localeCompare(b.utc)||b.count-a.count||a.host.localeCompare(b.host));
  return d;
}

export type SupportingRows={counts:string|null;code_hash:string|null;windows_json:string|null;windows_hash:string|null;observed:string|null};
export const supportingFields='e.counts,e.checksum code_hash,t.payload windows_json,t.checksum windows_hash,t.observed_at observed';
export const supportingJoin=`LEFT JOIN homepage_error_evidence e ON r.origin='operator' AND e.report_id=r.id
  AND e.website_id=r.website_id AND e.source_checksum=r.checksum
  LEFT JOIN homepage_error_windows t ON t.report_id=e.report_id AND t.website_id=e.website_id
  AND t.source_checksum=e.source_checksum AND t.code_checksum=e.checksum`;

export async function breakdown(row:SupportingRows,data:EdgeData,requests:number,errors:number){
  let raw:unknown=data.routes?.homeErrors;
  let details:unknown=raw===undefined?undefined:data.routes?.errorWindows;
  let byDay:Record<string,number>|undefined;
  let peak:{date:string;count:number}|null=null;
  if(raw===undefined&&row.counts&&row.code_hash===await digest(row.counts)){
    const r=statusData.safeParse(json(row.counts));
    if(r.success&&r.data.requests===requests&&r.data.serverErrors===errors&&r.data.starts===data.starts&&
      r.data.ends===data.ends&&same(r.data.hosts,data.hosts)){
      raw=r.data.codes;
      const days=Object.entries(r.data.days??{}).sort(([a,x],[b,y])=>y-x||a.localeCompare(b));
      if(errors>0&&days.every(([d])=>d>=data.starts&&d<=data.ends)&&days.reduce((sum,[,n])=>sum+n,0)===errors){
        peak={date:days[0][0],count:days[0][1]};
        byDay=r.data.days;
        if(row.windows_json&&row.windows_hash===await digest(row.windows_json)){
          const value=json(row.windows_json);
          if(value&&typeof value==='object'&&'observedAt' in value&&value.observedAt===row.observed)details=value;
        }
      }
    }
  }
  const parsed=codes.safeParse(raw);
  if(!parsed.success||Object.values(parsed.data).reduce((sum,n)=>sum+n,0)!==errors)return {codes:null,peak:null};
  const windows=details?validateWindows(details,{...data,requests,serverErrors:errors,codes:parsed.data,byDay}):undefined;
  if(windows&&!peak){
    const days:Record<string,number>={};
    for(const m of windows.minutes){
      const day=m.utc.slice(0,10);days[day]=(days[day]||0)+m.count;
    }
    const [date,count]=Object.entries(days).sort(([a,x],[b,y])=>y-x||a.localeCompare(b))[0];
    peak={date,count};
  }
  return {codes:parsed.data,peak,windows};
}


type Access={zone:string;hosts:string[];key:string;domain:string};
const group=z.object({
  dimensions:z.object({clientRequestHTTPHost:z.string(),datetimeMinute:minute,edgeResponseStatus:status,
    originResponseStatus:z.number().int().min(0).max(599),clientRequestHTTPMethodName:z.string().max(32)}).strict(),
  count:count.positive(),avg:z.object({sampleInterval:z.number().finite().positive()}).strict()
}).strict();
const dailyResult=z.object({data:z.object({viewer:z.object({zones:z.array(z.record(z.string().regex(/^day[0-6]$/),
  z.array(group).max(159))).length(1)})}),errors:z.array(z.unknown()).max(0).nullish()});

// One optional GraphQL request. Daily windows reduce adaptive sampling.
// Never request visitor identifiers, URLs, headers, bodies or query strings.
// Incomplete or plan-limited detail cannot invalidate the original report.
export async function readErrorWindows(env:Env,access:Access,source:Source):Promise<ErrorWindows|undefined>{
  if(!complete(source)||source.ends>=new Date().toISOString().slice(0,10)||source.serverErrors<1||
    source.serverErrors>source.requests||!same(source.hosts,access.hosts)||!publicDomain(access.domain)||access.domain!==access.domain.toLowerCase()||
    !same(source.hosts,scopeHosts(access.domain,access.hosts))||
    !/^[a-f0-9]{32}$/.test(access.zone))return;
  const days=Array.from({length:8},(_,i)=>new Date(Date.parse(source.starts)+86400000*i).toISOString().slice(0,10));
  const parts=days.slice(0,7).map((start,i)=>`day${i}:httpRequestsAdaptiveGroups(limit:160,filter:{
     clientRequestHTTPHost_in:$hosts,clientRequestPath:"/",requestSource:"eyeball",edgeResponseStatus_geq:500,edgeResponseStatus_lt:600,
     datetime_geq:"${start}T00:00:00Z",datetime_lt:"${days[i+1]}T00:00:00Z"}){
       dimensions{clientRequestHTTPHost datetimeMinute edgeResponseStatus originResponseStatus clientRequestHTTPMethodName}
       count avg{sampleInterval}
     }`);
  const query=`query ErrorMinutes($id:String!, $hosts:[String!]!){viewer{zones(filter:{zoneTag:$id}){${parts.join('\n')}}}}`;
  const raw=await remote<unknown>(env,'Cloudflare homepage','https://api.cloudflare.com/client/v4/graphql',{
    method:'POST',headers:bearer(access.key),body:JSON.stringify({query,variables:{id:access.zone,hosts:access.hosts}})
  },650000).catch(()=>null);
  const result=dailyResult.safeParse(raw);
  if(!result.success)return;
  const rows=result.data.data.viewer.zones[0];
  const minutes:ErrorMinute[]=[];
  let sampled=false;
  for(let i=0;i<7;i++){
    const data=rows['day'+i];
    if(!data)return;
    for(const {dimensions:d,avg,count} of data){
      if(d.datetimeMinute.slice(0,10)!==days[i]||!source.hosts.includes(d.clientRequestHTTPHost))return;
      const method=methods.find(v=>v===d.clientRequestHTTPMethodName)??'Other';
      minutes.push({host:d.clientRequestHTTPHost,utc:d.datetimeMinute,method,
        status:d.edgeResponseStatus,origin:d.originResponseStatus||null,count});
      if(avg.sampleInterval>1)sampled=true;
    }
  }
  const {starts,ends,requests,serverErrors,hosts}=source;
  return validateWindows({starts,ends,hosts,requests,serverErrors,minutes,sampled,observedAt:new Date().toISOString()},source);
}
