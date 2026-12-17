import {expect,it} from 'vitest';
import {errorCsv,logAdvice,summarizeErrors,type ErrorWindows} from '../src/shared/home-errors';
import {breakdown,readErrorWindows,validateWindows} from '../src/worker/home-errors';
import {digest} from '../src/worker/policy';
import type {EdgeData} from '../src/shared/cloudflare';
import type {Env} from '../src/worker/router';

const host='alpha.example.org',www='www.'+host;
const report={starts:'2025-06-22',ends:'2025-06-28',hosts:[host,www],requests:100,serverErrors:4};
const source={...report,days:7,codes:{500:1,522:2,503:1},byDay:{'2025-06-22':2,'2025-06-28':2}};
const observedAt='2025-06-29T01:04:12Z';
const detail:ErrorWindows={...report,observedAt,sampled:true,minutes:[
  {host,utc:'2025-06-22T03:26:00Z',status:500,origin:500,method:'POST',count:1},
  {host:www,utc:'2025-06-22T03:26:00Z',status:503,origin:200,method:'GET',count:1},
  {host,utc:'2025-06-28T04:41:00Z',status:522,origin:null,method:'HEAD',count:2},
]};
const access={domain:host,key:'fixture-read',hosts:source.hosts,zone:'1'.repeat(32)};
const [a,b,c]=detail.minutes;

it('validates exact daily and status totals, scope, ranges and safe fields before exposing a minute',()=>{
  expect(validateWindows({...detail,minutes:[c,b,a]},source)).toEqual(detail);
  const bad=[{starts:report.ends},{ends:'2025-06-29'},{hosts:[host]},{requests:101},{serverErrors:5},{minutes:[a,a,c]},
    {observedAt:'2025-06-28T23:59:59Z'},{observedAt:'2999-06-30T00:00:00Z'},{extra:'hidden'},
    ...[{count:0},{count:-2},{count:1.2},{status:499},{status:600},{origin:0},{origin:600},{host:'outside.example.org'},
      {method:'=HYPERLINK'},{utc:'2025-06-21T00:00:00Z'},{utc:'2025-06-29T00:00:00Z'},{utc:'2025-06-22T11:00:42Z'},
      {url:'private'}].map(value=>({minutes:[{...a,...value},b,c]}))];
  for(const change of bad)expect(validateWindows({...detail,...change},source)).toBeUndefined();
  for(const change of [{days:28},{codes:{500:4}},{byDay:{[report.starts]:4}},{requests:3}]){
    expect(validateWindows(detail,{...source,...change})).toBeUndefined();
  }
  for(const hosts of [[host,host],[host,'other.example.org'],[host,'127.0.0.1']]){
    expect(validateWindows({...detail,hosts,minutes:[a,{...b,host:hosts[1]},c]},{...source,hosts})).toBeUndefined();
  }
});

it('aggregates across hostnames, picks the earliest tie and exports the entire window with neutral CSV cells',()=>{
  expect(summarizeErrors(detail)).toEqual({originErrors:1,noOriginStatus:2,otherOrigin:1,
    peakUtc:a.utc,peakCount:2,minuteCount:2,sampled:true,observedAt});
  const csv=errorCsv(detail);
  expect(csv.trim().split('\r\n')).toHaveLength(4);
  expect(csv).toContain('No code reported');
  expect(csv).toContain('"POST"');
  expect(csv).not.toContain(access.key);
  expect(errorCsv({...detail,minutes:[{...a,host:'=hidden\r\n"x"'}]})).toContain('"\u0027=hidden  ""x"""');
  expect(logAdvice(c)).toContain('timeouts');
  expect(logAdvice({...a,status:525,origin:null})).toContain('verification enabled');
});

it('ignores detached or modified supporting records without discarding validated status codes',async()=>{
  const counts=JSON.stringify({...report,codes:source.codes,days:source.byDay}),payload=JSON.stringify(detail);
  const row={counts,code_hash:await digest(counts),windows_json:payload,windows_hash:await digest(payload),observed:observedAt};
  const data:EdgeData={...report,days:7,daily:[],browser:'empty',edgeSampled:true,browserSampled:false};
  const read=(changes={})=>breakdown({...row,...changes},data,report.requests,report.serverErrors);
  expect((await read()).windows).toEqual(detail);
  expect((await read({code_hash:'zero'}))).toEqual({codes:null,peak:null});
  const malformed='{',wrong=JSON.stringify({...detail,minutes:[a,b,{...c,status:523}]});
  for(const change of [{observed:'2025-06-30'}, {windows_hash:null}, {windows_json:null},
    {windows_json:malformed,windows_hash:await digest(malformed)}, {windows_json:wrong,windows_hash:await digest(wrong)}]){
    const result=await read(change);
    expect(result.codes).toEqual(source.codes);
    expect(result.windows).toBeUndefined();
  }
});

it('queries only approved homepage groups and refuses partial, inconsistent or plan-limited detail',async()=>{
  const group=({host,utc,status,method,origin,count}:typeof a)=>({dimensions:{clientRequestHTTPHost:host,
    datetimeMinute:utc,edgeResponseStatus:status,clientRequestHTTPMethodName:method,originResponseStatus:origin??0},
    count,avg:{sampleInterval:host===www?2:1}});
  const days={day0:[group(a),group(b)],day1:[],day2:[],day3:[],day4:[],day5:[],day6:[group(c)]};
  let calls=0;
  const run=(rows:object,errors:unknown=null,s=source,scope=access)=>{
    const env:Env={PROVIDER_FETCH:async(url,init)=>{
      calls++;
      expect(String(url)).toBe('https://api.cloudflare.com/client/v4/graphql');
      expect(init?.redirect).toBe('manual');
      const {variables,query}=JSON.parse(String(init?.body));
      expect(variables).toEqual({hosts:report.hosts,id:access.zone});
      expect(query.match(/clientRequestPath:"\/"/g)).toHaveLength(7);
      expect(query).not.toMatch(/clientIP|referer|userAgent|clientRequestURI|queryString|fixture-read/i);
      expect(query).toContain('datetime_lt:"2025-06-29T00:00:00Z"');
      return Response.json({data:{viewer:{zones:[rows]}},errors,extensions:{unrelated:'not persisted'}});
    }};
    return readErrorWindows(env,scope,s);
  };
  expect(await run(days)).toEqual({...detail,observedAt:expect.any(String)});
  expect(await run({...days,day6:[group({...c,method:'Other'})]},[])).toMatchObject({serverErrors:4});
  expect(await run(days,[{message:'unavailable'}])).toBeUndefined();
  for(const change of [{day1:undefined},{day2:[group(a)]},{day6:[group({...c,host:'other.example.org'})]},
    {day0:Array(160).fill(group(a))},{day6:[]},{day6:[{...group(c),untrusted:'extra'}]}]){
    expect(await run({...days,...change})).toBeUndefined();
  }
  const total=calls;
  expect(await run(days,null,{...source,days:28})).toBeUndefined();
  expect(await run(days,null,{...source,serverErrors:0})).toBeUndefined();
  for(const change of [{domain:'other.example.org'},{zone:'foreign'},{hosts:[host]},{domain:host.toUpperCase()}]){
    expect(await run(days,null,source,{...access,...change})).toBeUndefined();
  }
  expect(calls).toBe(total);
});
