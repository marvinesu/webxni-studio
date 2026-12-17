import {expect,it} from 'vitest';
import {mockSite} from './sample-site';
import {registrationDate,registryUrl} from '../src/worker/registry';
import {cloudflareData,readZone,routeCounts,scopeHosts,edgeDates} from '../src/worker/cloudflare-data';
import {latestCloudflare} from '../src/worker/cloudflare';
import {runScheduled} from '../src/worker/jobs';
import type {CloudReport} from '../src/shared/cloudflare';

const site='daniels-main',host='danielslockkey.com',base='businesses/daniels/websites/'+site+'/studio/';
const key='fictional-zone-read-token',zone='a'.repeat(32),account='b'.repeat(32);
const token={action:'cloudflare',confirmDomain:host,key};
const json=(v:unknown)=>new Response(JSON.stringify(v),{headers:{'content-type':'application/json'}});
const checked={objectClassName:'domain',ldhName:host.toUpperCase(),events:[
  {eventAction:'registration',eventDate:'2019-07-30T17:00:00Z'},
  {eventAction:'expiration',eventDate:'2031-07-30T23:00:00-03:00'}],entities:[{contact:'never keep'}]};
function fixture(){
  const app=mockSite(),{env,sqlite,api}=app;
  env.VAULT_KEY='b'.repeat(43);
  sqlite.exec(`INSERT INTO site_inventory(website_id,platform,aliases) VALUES('daniels-main','repository','["other.example.org","www.danielslockkey.com"]');
    INSERT INTO users(id,email,display_name) VALUES ('mine','mine@example.invalid','Fictional editor'),('read','read@example.invalid','Fictional reviewer');
    INSERT INTO site_memberships(id,business_id,website_id,user_id,role)
    VALUES ('test-ep','daniels','daniels-main','mine','editor'),('test-reviewer','daniels','daniels-main','read','reviewer');`);
  let mode='',requests=0;
  const call=(action:string,data?:unknown,as?:string)=>api(base+action,as,data);
  env.PROVIDER_FETCH=async (url,init)=>{
    requests++;
    expect(init?.redirect).toBe('manual');
    const u=new URL(String(url)),headers=new Headers(init?.headers);
    if(u.hostname==='rdap.verisign.com'){
      expect(headers.has('authorization')).toBe(false);
      expect(u.pathname).toBe('/com/v1/domain/'+host);
      return json(checked);
    }
    expect(headers.get('authorization')).toBe('Bearer '+key);
    expect(u.origin).toBe('https://api.cloudflare.com');
    if(u.pathname==='/client/v4/zones'){
      if(u.searchParams.has('page')){
        expect(u.searchParams.get('status')).toBe('active');
        const page=Number(u.searchParams.get('page'));
        const row={name:host,status:'active',id:zone,account:{id:account}};
        return json({success:true,result:page===1?[{...row,name:'unrelated.example.org'}]:mode==='duplicate'?[row,row]:[row],
          result_info:{page,total_pages:2}});
      }
      expect(u.searchParams.get('name')).toBe(host);
      if(mode==='redirect')return new Response(null,{status:302,headers:{location:'https://other.example.org/'}});
      return json({success:true,result:[{name:mode==='zone'?'another.example.org':host,id:zone,account:{id:mode==='transfer'?'e'.repeat(32):account},status:'active'}]});
    }
    expect(u.pathname).toBe('/client/v4/graphql');
    const {query,variables:v}=JSON.parse(String(init?.body));
    expect(v.hosts).toEqual([host,'www.'+host]);
    expect(query).not.toContain(key);
    if(query.includes('query ErrorMinutes')){
      expect(v.id).toBe(zone);
      const {starts}=edgeDates(7);
      const minute=(name:string,code:number,count:number)=>({dimensions:{clientRequestHTTPHost:name,
        edgeResponseStatus:code,originResponseStatus:code===503?503:0,clientRequestHTTPMethodName:'GET',
        datetimeMinute:starts+'T15:17:00Z'},count,avg:{sampleInterval:1}});
      const periods={day0:[minute(host,521,2),minute('www.'+host,521,3),minute(host,503,1)],
        day1:[],day2:[],day3:[],day4:[],day5:[],day6:[]};
      return json({data:{viewer:{zones:[periods]}},errors:mode==='hidden'?[{message:key}]:null});
    }
    const date=mode==='outside'?'2001-01-01':v.start.slice(0,10),avg={sampleInterval:5};
    if(query.includes('query Browser')){
      expect(v.id).toBe(account);
      if(mode==='unavailable')return json({errors:[{message:key}]});
      const head={dimensions:{requestHost:mode==='browser'?'other.example.org':host,date},count:15,avg};
      return json({data:{viewer:{accounts:[{
        rumPageloadEventsAdaptiveGroups:mode==='empty'?[]:[head],
        rumWebVitalsEventsAdaptiveGroups:mode==='empty'?[]:[{...head,sum:{lcpGood:10,lcpNeedsImprovement:0,lcpPoor:5,
          clsGood:15,clsNeedsImprovement:0,clsPoor:0,inpGood:0,inpNeedsImprovement:0,inpPoor:0}}]
      }]}}});
    }
    expect(v.id).toBe(zone);
    if(mode==='error')return json({errors:[{message:'leak '+key}],data:null});
    const group=(domain:string,status:number,count:number,path?:string)=>({dimensions:{clientRequestHTTPHost:domain,edgeResponseStatus:status,
      ...(path?{clientRequestPath:path}:{date})},count,avg,sum:{visits:status===200?2:0,edgeResponseBytes:233}});
    const rows=v.paths?[group(host,200,10,mode==='route'?'/bogus/':v.paths[0]),
      ...(['codes','hidden'].includes(mode)?[group(host,521,2,'/'),group('www.'+host,521,3,'/'),group(host,503,1,'/'),...(v.paths.includes('/services/')?[group(host,500,15,'/services/')]:[]),group(host,404,4,'/')]:[])]:
      [group(mode==='host'?'bad.example.org':host,200,100),group('www.'+host,404,3),group(host,503,1)];
    return json({data:{viewer:{zones:[{httpRequestsAdaptiveGroups:rows}]}}});
  };
  return {...app,call,switchMode:(v:string)=>{mode=v;},count:()=>requests};
}

it('checks a trusted registry without retaining contact data or choosing any billing date',async()=>{
  const {call,sqlite,api,env,count}=fixture();
  for(const user of ['mine','read'])expect((await call('registry',{action:'check'},user)).status).toBe(403);
  expect((await call('registry',{action:'check',host:'other.example.org'})).status).toBe(400);
  expect(count()).toBe(0);
  const result=await call('registry',{action:'check'});
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({registeredDomain:host,expiresOn:'2031-07-31'});
  const kept=sqlite.prepare('SELECT * FROM registry_checks').get();
  expect(JSON.stringify(kept)).not.toContain('never keep');
  const data=await (await api('portfolio')).json<{sites:{id:string}[]}>();
  expect(data.sites.find(x=>x.id===site)).toMatchObject({registryExpires:'2031-07-31',renewOn:null,dnsRenewOn:null,pauseOnExpiry:0});
  for(const x of ['www.example.com','example.test','localhost','other.com@bad.org','other.com/path.com'])expect(registryUrl(x)).toBeNull();
  expect(registryUrl('example.org')).toBe('https://rdap.publicinterestregistry.org/rdap/domain/example.org');
  env.PROVIDER_FETCH=async()=>json({...checked,ldhName:'other.com'});
  await expect(registrationDate(env,host)).rejects.toThrow('unexpected domain');
  env.PROVIDER_FETCH=async()=>json({...checked,events:[...checked.events,checked.events[1]]});
  await expect(registrationDate(env,host)).rejects.toThrow('one expiration date');
});
it('separates hostname-scoped traffic, independent browser samples and known route estimates',async()=>{
  const {env,switchMode}=fixture();
  expect(edgeDates(7,Date.parse('2026-05-07T11:45:00Z'))).toMatchObject({starts:'2026-04-30',ends:'2026-05-06'});
  expect(()=>edgeDates(90)).toThrow('7 or 28');
  expect(scopeHosts(host,['other.example.org'])).toEqual([host]);
  const cfg=await readZone(env,key,host,['www.'+host]);
  const data=await cloudflareData(env,cfg,28);
  expect(data.edge).toEqual({bytes:699,requests:104,visits:2,clientErrors:3,notFound:3,serverErrors:1});
  expect(data.daily).toHaveLength(1);
  expect(data.daily[0].edge).toEqual(data.edge);
  expect(data.browserSampled&&data.edgeSampled).toBe(true);
  expect(data.vitals?.lcpPoor).toBe(5);
  expect((await routeCounts(env,cfg,7,['/private/secret/','/login/','/','/?account=a','/services/']))?.checked).toBe(2);
  switchMode('codes');
  const pages=await routeCounts(env,cfg,7,['/','/services/']);
  expect(pages?.homeErrors).toEqual({'521':5,'503':1});
  expect(pages?.pages.find(p=>p.path==='/')).toMatchObject({requests:20,serverErrors:6,notFound:4});
  switchMode('empty');
  expect((await cloudflareData(env,cfg,7)).browser).toBe('empty');
  switchMode('unavailable');
  const noData=await cloudflareData(env,cfg,7);
  expect(noData.browser).toBe('unavailable');
  expect(noData.pageLoads).toBeUndefined();
  for(const mode of ['host','outside','browser']){switchMode(mode);await expect(cloudflareData(env,cfg,28)).rejects.toThrow('outside');}
  switchMode('route');await expect(routeCounts(env,cfg,7,['/'])).rejects.toThrow('reported route');
  switchMode('zone');await expect(readZone(env,key,host,[])).rejects.toThrow('matching active zone');
  switchMode('redirect');await expect(readZone(env,key,host,[])).rejects.toThrow('302');
});

it('keeps the token isolated, enforces action scope and revokes the scheduled connection',async()=>{
  const {db,call,sqlite,env,count,switchMode}=fixture();
  expect((await call('connections',token,'mine')).status).toBe(403);
  expect((await call('connections',{...token,confirmDomain:'other.com'})).status).toBe(409);
  expect(count()).toBe(0);
  const result=await call('connections',token);
  expect(result.status).toBe(200);
  const body=await result.text();
  for(const secret of [key,account,zone,'generation'])expect(body).not.toContain(secret);
  expect(body).toContain('cloudflare');
  const stored=sqlite.prepare('SELECT * FROM site_credentials').all();
  expect(JSON.stringify(stored)).not.toContain(key);
  expect(stored).toHaveLength(1);
  expect((await latestCloudflare(db,site,28))?.origin).toBe('connection');
  expect(await latestCloudflare(db,'caliview-main',28)).toBeNull();
  expect(await latestCloudflare(db,site,7)).toBeNull();
  const input={action:'sync',provider:'cloudflare',days:7};
  expect((await call('measurements',input,'mine')).status).toBe(403);
  expect((await call('measurements',input)).status).toBe(200);
  const selected=await (await call('measurements?days=7')).json<{cloudflare:CloudReport}>();
  expect(selected.cloudflare.routes?.pages).toEqual([{path:'/',visits:2,requests:10,ok:10,notFound:0,serverErrors:0}]);
  const plan={action:'schedule',task:{kind:'sync',provider:'cloudflare',days:28},intervalHours:24};
  expect((await call('agent',{...plan,task:{...plan.task,days:90}})).status).toBe(400);
  expect((await call('agent',plan)).ok).toBe(true);
  await runScheduled(env);
  expect(sqlite.prepare("SELECT state FROM agent_runs WHERE kind='sync'").get()?.state).toBe('completed');
  switchMode('transfer');
  expect((await call('measurements',input)).status).toBe(409);
  switchMode('error');
  const denied=await call('measurements',input);
  expect(denied.status).toBe(502);
  expect(await denied.text()).not.toContain(key);
  expect(JSON.stringify(sqlite.prepare("SELECT * FROM site_connections").all())).not.toContain(key);
  sqlite.exec("UPDATE site_inventory SET aliases='[]' WHERE website_id='daniels-main'");
  expect(await latestCloudflare(db,site,28)).toBeNull();
  expect((await call('measurements',input)).status).toBe(409);
  sqlite.exec(`UPDATE site_inventory SET aliases='["www.danielslockkey.com"]' WHERE website_id='daniels-main'`);
  expect((await call('connections',{action:'disconnect',provider:'cloudflare',confirm:true})).ok).toBe(true);
  expect(await latestCloudflare(db,site,7)).toBeNull();
  expect(sqlite.prepare("SELECT enabled FROM site_schedules WHERE kind='sync-cloudflare'").get()?.enabled).toBe(0);
  expect(sqlite.prepare("SELECT * FROM site_credentials").get()).toBeUndefined();
});
it('rechecks individual known routes under the owner grant and separately records current HTTP status',async()=>{
  const {env,call}=fixture();
  const op={action:'check-route',path:'/'};
  expect((await call('measurements',op,'read')).status).toBe(403);
  expect((await call('measurements',{...op,path:'/other/'})).status).toBe(403);
  expect((await call('measurements',{...op,path:'/login/'})).status).toBe(400);
  expect((await call('measurements',op,'mine')).status).toBe(200);
  const fake=(to:string|null)=>{env.SITE_FETCH=async input=>String(input).endsWith('robots.txt')?
    new Response('User-agent: *\nAllow: /'):to?new Response(null,{status:301,headers:{location:to}}):new Response(null,{status:404});};
  fake('/login/');expect((await call('measurements',op)).status).toBe(502);
  fake('https://elsewhere.example.org/');expect((await call('measurements',op)).status).toBe(502);
  fake(null);
  expect(await (await call('measurements',op)).json()).toMatchObject({status:404,path:'/',source:'worker'});
  expect(await (await call('measurements')).json()).toMatchObject({checks:[{path:'/',status:404}]});
});

it('matches traffic to exact baseline dates and the selected route without mutating the evidence',async()=>{
  const {call,sqlite}=fixture();
  expect((await call('connections',token)).ok).toBe(true);
  for(const path of [undefined,'/']){
    expect((await call('measurements',{action:'baseline',days:28,title:'Verified comparison',path})).status).toBe(201);
  }
  const before=sqlite.prepare('SELECT before_json FROM measurement_baselines').all();
  const pairs=async()=>(await (await call('measurements')).json<{baselines:import('../src/shared/impact').ImpactRow[]}>()).baselines;
  const rows=await pairs();
  expect(rows.find(x=>!x.before.path)?.before.cloudflare?.totals).toEqual({requests:104,visits:2,notFound:3,serverErrors:1,pageLoads:15});
  expect(rows.find(x=>x.before.path==='/')?.before.cloudflare?.totals).toEqual({requests:10,visits:2,notFound:0,serverErrors:0});
  expect(sqlite.prepare('SELECT before_json FROM measurement_baselines').all()).toEqual(before);
  sqlite.exec("UPDATE measurement_baselines SET before_json=json_set(before_json,'$.window.ends','2000-01-01')");
  expect((await pairs()).every(x=>!x.before.cloudflare)).toBe(true);
});

const multi='portfolio?view=cloudflare';
const scan={action:'match',key};
type Choices=import('../src/shared/cloudflare').ZoneMatches;
async function selected(app:ReturnType<typeof fixture>){
  const r=await app.api(multi,undefined,scan);
  expect(r.status).toBe(200);
  expect(r.headers.get('cache-control')).toContain('no-store');
  const result:Choices=await r.json();
  expect(result.matches).toHaveLength(1);
  const m=result.matches[0];
  expect(m).toMatchObject({site,zoneName:host,hosts:[host,'www.'+host]});
  for(const secret of [key,zone,account,'unrelated.example.org','other.example.org'])expect(JSON.stringify(result)).not.toContain(secret);
  return {action:'link',site,hosts:m.hosts,proof:m.proof,daily:false};
}
it('lets administrators review matches and authorize daily reports only for their selections',async()=>{
  const app=fixture(),{sqlite,api,count,call}=app;
  sqlite.exec(`INSERT INTO users(id,email,display_name) VALUES('owner','owner@example.invalid','Test Owner');
    INSERT INTO memberships(id,business_id,organization_id,user_id,role) VALUES('own','daniels','webxni','owner','business_owner');`);
  for(const u of ['mine','read','owner'])expect((await api(multi,u,scan)).status).toBe(403);
  expect(count()).toBe(0);
  const selection=await selected(app);
  expect(count()).toBe(2);
  expect(sqlite.prepare('SELECT 1 FROM site_credentials').get()).toBeUndefined();
  expect(sqlite.prepare('SELECT 1 FROM site_schedules').get()).toBeUndefined();
  expect((await api(multi,'owner',selection)).status).toBe(403);
  for(const wrong of [{site:'caliview-main'},{hosts:[host]},{proof:selection.proof.slice(0,70)+'a'.repeat(60)}]){
    expect((await api(multi,undefined,{...selection,...wrong})).status).toBe(409);
  }
  expect(count()).toBe(2);
  const linked=await api(multi,undefined,{...selection,daily:true});
  expect(linked.status).toBe(200);
  expect(await linked.json()).toEqual({daily:true,empty:false,browser:'reported'});
  expect(sqlite.prepare('SELECT website_id,interval_hours,enabled FROM site_schedules').all()).toEqual([{website_id:site,interval_hours:24,enabled:1}]);
  expect(sqlite.prepare("SELECT scope FROM site_credentials WHERE provider='cloudflare'").all()).toEqual([{scope:site}]);
  const history=JSON.stringify(sqlite.prepare('SELECT details_json FROM audit_events').all());
  for(const value of [key,selection.proof,account,zone])expect(history).not.toContain(value);
  expect((await (await api(multi,undefined,scan)).json<Choices>()).matches).toHaveLength(0);
  expect((await api(multi,undefined,selection)).status).toBe(409);
  expect((await call('connections',{action:'disconnect',provider:'cloudflare',confirm:true})).ok).toBe(true);
  expect((await api(multi,undefined,selection)).status).toBe(409);
  expect((await api(multi,undefined,await selected(app))).status).toBe(200);
  expect(sqlite.prepare('SELECT enabled FROM site_schedules').get()?.enabled).toBe(0);
});
it('refuses ambiguous, stale, transferred and cross-user zone choices',async()=>{
  const app=fixture(),{sqlite,api,switchMode}=app;
  sqlite.exec(`INSERT INTO users(id,email,display_name) VALUES('other','other@example.invalid','Other');
    INSERT INTO memberships(id,business_id,organization_id,user_id,role) VALUES('second',NULL,'webxni','other','webxni_admin');`);
  switchMode('duplicate');
  expect((await (await api(multi,undefined,scan)).json<Choices>()).matches).toHaveLength(0);
  switchMode('');
  const selection=await selected(app);
  expect((await api(multi,'other',selection)).status).toBe(409);
  switchMode('transfer');
  expect((await api(multi,undefined,selection)).status).toBe(409);
  switchMode('');
  sqlite.exec("UPDATE site_inventory SET aliases='[]' WHERE website_id='daniels-main'");
  expect((await api(multi,undefined,selection)).status).toBe(409);
  sqlite.exec("DELETE FROM site_permissions WHERE website_id='daniels-main'");
  expect((await api(multi,undefined,selection)).status).toBe(403);
  expect((await (await api(multi,undefined,scan)).json<Choices>()).matches).toHaveLength(0);
  expect(sqlite.prepare('SELECT 1 FROM site_credentials').get()).toBeUndefined();
});
it('rolls back a multi-site or individual grant if the operator loses access while Cloudflare responds',async()=>{
  for(const bulk of [true,false]){
    const app=fixture(),{sqlite,api,env,call}=app;
    const selection=await selected(app);
    const fetcher=env.PROVIDER_FETCH!;
    env.PROVIDER_FETCH=async(url,init)=>{
      if(String(url).endsWith('/graphql'))sqlite.exec("UPDATE users SET status='disabled' WHERE id='user-webxni-admin'");
      return fetcher(url,init);
    };
    const res=bulk?await api(multi,undefined,{...selection,daily:true}):await call('connections',token);
    expect(res.status).toBe(409);
    for(const table of ['cloudflare_reports','site_credentials','site_connections','site_schedules']){
      expect(sqlite.prepare('SELECT 1 FROM '+table).get()).toBeUndefined();
    }
  }
});

it('requests extra detail only for a week with errors and keeps normal reporting when the optional query is restricted',async()=>{
  const {call,db,switchMode,count}=fixture();
  switchMode('codes');
  expect((await call('connections',token)).status).toBe(200);
  expect(await latestCloudflare(db,site,28,undefined,true)).not.toHaveProperty('errorWindows');
  const first=count(),input={action:'sync',provider:'cloudflare',days:7};
  expect((await call('measurements',input)).status).toBe(200);
  expect(count()-first).toBe(first+1);
  for(const as of [undefined,'mine','read']){
    const response=await call('measurements?days=7',undefined,as);
    expect(response.status).toBe(200);
    const {cloudflare}=await response.json<{cloudflare:CloudReport}>();
    expect(cloudflare.errorSummary).toMatchObject({originErrors:1,noOriginStatus:5,peakCount:6,minuteCount:1});
    expect(cloudflare.routes?.errorWindows).toBeUndefined();
    if(as==='read')expect(cloudflare.errorWindows).toBeUndefined();
    else expect(cloudflare.errorWindows?.minutes).toHaveLength(3);
    expect(JSON.stringify(cloudflare)).not.toContain(key);
  }
  switchMode('hidden');
  expect((await call('measurements',input)).status).toBe(200);
  const report=await latestCloudflare(db,site,7,undefined,true);
  expect(report?.routes?.homeErrors).toEqual({521:5,503:1});
  expect(report?.errorWindows).toBeUndefined();
  expect(report?.errorSummary).toBeUndefined();
  expect(JSON.stringify(report)).not.toContain(key);
});
