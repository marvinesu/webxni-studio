import {expect,it} from 'vitest';
import {database} from './database';
import {closeBaselines,impactDates} from '../src/worker/impact';
import {nonce,saveCredential} from '../src/worker/vault';
import {connect,appScope,accountScope} from '../src/worker/providers';
import type {ImpactRow} from '../src/shared/impact';
const endpoint='businesses/daniels/websites/daniels-main/studio/measurements';
const site='daniels-main',actor='user-webxni-admin';
it('compares complete, adjacent calendar periods across leap days and new years',()=>{
  expect(impactDates('2024-02-29',7)).toEqual({before:{starts:'2024-02-22',ends:'2024-02-28'},after:{starts:'2024-03-01',ends:'2024-03-07'},due:'2024-03-11'});
  expect(impactDates('2024-12-31 23:50:02',28).after).toEqual({starts:'2025-01-01',ends:'2025-01-28'});
  expect(()=>impactDates('2025-05-19',8)).toThrow();
});
function setup(){
  const fixture=database(),{api,sqlite}=fixture;
  const create=async(path?:string)=>{
    const r=await api(endpoint,actor,{action:'baseline',title:'Test change',days:7,path});
    expect(r.status).toBe(201);
    return (await r.json() as {id:string}).id;
  };
  const move=(id:string)=>{
    const {before,due}=impactDates('2024-02-29',7);
    sqlite.prepare(`UPDATE measurement_baselines SET created_at='2024-02-29 13:50:00',due_on=?,
      before_json=json_set(before_json,'$.window',json(?)) WHERE id=?`).run(due,JSON.stringify(before),id);
  };
  const read=async(id:string)=>((await (await api(endpoint)).json() as {baselines:ImpactRow[]}).baselines.find(r=>r.id===id)!);
  return {...fixture,create,move,read};
}
it('uses the original dates even if the scheduler runs late and counts only matching signed leads for a page',async()=>{
  const {api,env,sqlite,create,move,read}=setup();
  sqlite.exec(`INSERT INTO lead_sources(website_id,kind,generation,domain,label,updated_by)
     VALUES ('daniels-main','form','g','danielslockkey.com','Example','user-webxni-admin');`);
  const lead=(id:string,date:string,path:string,status='won')=>{
    sqlite.prepare(`INSERT INTO leads(id,business_id,website_id,status,source,created_at) VALUES(?,'daniels',?,?,'Example',?)`)
      .run(id,site,status,date);
    sqlite.prepare(`INSERT INTO lead_receipts(lead_id,website_id,kind,event_id,generation,payload_hash,path) VALUES(?,?,'form',?,'g','abc',?)`)
      .run(id,site,id,path);
  };
  lead('before',new Date(Date.now()-86400000).toISOString(),'/');
  const id=await create('/');
  expect((await read(id)).before.leads).toEqual({total:1,won:1,calls:0,forms:1});
  move(id);
  for(const [id,date,path] of [['day','02-29','/'],['one','03-01','/'],['two','03-07','/'],['late','03-08','/'],['other','03-03','/services/']])
    lead(id,'2024-'+date+' 23:59:59',path);
  lead('spam','2024-03-02','/','spam');
  await Promise.all([closeBaselines(env),closeBaselines(env)]);
  const row=await read(id);
  expect(row.measuredAt).toBeTruthy();
  expect(row.after).toMatchObject({leads:{total:2,won:2,forms:2,calls:0},window:{starts:'2024-03-01',ends:'2024-03-07'}});
  expect(row.attempts).toBe(1);
  expect((await api(endpoint,actor,{action:'retry',id})).status).toBe(409);
  expect((await api(endpoint,actor,{action:'baseline',title:'unapproved',path:'/missing/',days:7})).status).toBe(403);
});
it('scopes Google reports to the original property and path, ignores Clarity lookback, and retries unavailable sources without changing dates',async()=>{
  const {api,sqlite,env,db,create,move,read}=setup();
  env.VAULT_KEY=nonce();
  const accountId='fake-grant',property='sc-domain:danielslockkey.com';
  const gsc=()=>connect(db,site,'gsc','connected',{property,accountId});
  const client='test.apps.googleusercontent.com';
  await db.batch([
    db.prepare("INSERT INTO provider_accounts(id,actor,provider) VALUES(?,?,'google')").bind(accountId,actor),
    await saveCredential(env,appScope,'google',actor,{clientId:client,clientSecret:'example-secret'}),
    await saveCredential(env,accountScope('google',actor),'oauth',actor,{accountId,client,refresh:'hidden-refresh'}),
    gsc(),connect(db,site,'clarity','connected',{property:'example'}),connect(db,site,'ga4','connected',{property:'properties/97',accountId})
  ]);
  const id=await create('/');move(id);
  await connect(db,site,'gsc','connected',{property:'sc-domain:other.test',accountId}).run();
  const requested:string[]=[];
  let googleCalls=0;
  env.PROVIDER_FETCH=async(url,init)=>{
    if(new URL(String(url)).hostname==='oauth2.googleapis.com')return Response.json({access_token:'hidden'});
    if(new URL(String(url)).pathname.endsWith('/dataStreams'))return Response.json({dataStreams:[{webStreamData:{defaultUri:'https://danielslockkey.com/'}}]});
    const data=JSON.parse(String(init?.body));
    if(String(url).endsWith('/query')){
      expect(data.dimensionFilterGroups[0].filters[0].expression).toBe('^https://(www\\.)?danielslockkey\\.com/([?]|$)');
      requested.push(data.startDate+' to '+data.endDate);
      return Response.json({rows:[{clicks:data.startDate==='2024-03-01'?10:4,impressions:100,position:4.5,ctr:.1}]});
    }
    if(String(url).includes('properties/97:runReport')){
      googleCalls++;
      expect(data.dimensionFilter.andGroup.expressions[1].filter.stringFilter).toMatchObject({value:'/',matchType:'EXACT'});
      return Response.json({rows:[{metricValues:[{value:'31'},{value:'23'},{value:'49'},{value:'18'},{value:'3'}]}]});
    }
    throw Error('Unexpected provider');
  };
  await closeBaselines(env);
  const partial=await read(id);
  expect(googleCalls).toBe(2);
  expect(requested).toEqual([]);
  expect(partial.message).toContain('retry');
  expect(partial.measuredAt).toBeNull();
  expect(partial.after?.channels.find(x=>x.provider==='gsc')?.notice).toContain('original property');
  expect(partial.after?.channels).toHaveLength(2);
  expect(partial.after?.channels.find(x=>x.provider==='ga4')?.totals).toMatchObject({sessions:31,keyEvents:3});
  await closeBaselines(env);
  expect(googleCalls).toBe(2);
  await gsc().run();
  expect((await api(endpoint,actor,{action:'retry',id})).status).toBe(200);
  await closeBaselines(env);
  expect(requested).toEqual(['2024-02-22 to 2024-02-28','2024-03-01 to 2024-03-07']);
  const completed=await read(id);
  expect(completed.measuredAt).toBeTruthy();
  expect(completed.after?.channels.find(x=>x.provider==='gsc')?.totals.clicks).toBe(10);
  expect(JSON.stringify(completed)).not.toContain('hidden');
  expect(sqlite.prepare('SELECT count(*) n FROM measurement_history').get()?.n).toBe(0);
});
it('leaves a cancelled comparison and paused website alone',async()=>{
  const {create,read,api,sqlite,move,env}=setup();
  const stopped=await create(),paused=await create();
  move(stopped);move(paused);
  expect((await api(endpoint,actor,{action:'stop',id:stopped})).status).toBe(200);
  expect((await read(stopped)).stoppedAt).toBeTruthy();
  sqlite.exec("INSERT INTO site_operations(website_id,state) VALUES('daniels-main','paused')");
  await closeBaselines(env);
  expect(sqlite.prepare('SELECT sum(attempts) n FROM measurement_baselines').get()?.n).toBe(0);
});
