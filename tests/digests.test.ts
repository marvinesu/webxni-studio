import {it,expect} from 'vitest';
import {base,mockSite} from './sample-site';
import {connect} from '../src/worker/providers';
import {snapshots} from '../src/worker/measurements';

const site='daniels-main',admin='user-webxni-admin';
const domain='danielslockkey.com',path=base.replace('editor','digests');
const entry={schema:1,kind:'search-console-month',property:'https://'+domain+'/',month:'2026-01',received:'2026-02-02',
  clicks:20,impressions:'2.47K',firstPages:4,desktop:3,mobile:17,tablet:0,topPages:[{path:'/',clicks:19}]};
const ms={schema:1,kind:'clarity-week',project:'example01',received:'2026-03-11',start:'2026-03-01',end:'2026-03-07',
  sessions:'2.7K',rageClicks:0,deadClicks:2,quickBacks:5,pagesPerSession:1.8,scrollDepth:43,errors:1.2};
const batch=(...entries:unknown[])=>({action:'import',entries,confirmDomain:domain});
it('keeps historical provider summaries out of current and cross-site analytics and protects exact imports',async()=>{
  const {api,db,sqlite}=mockSite();
  const run=(request:unknown)=>api(path,admin,request);
  sqlite.exec(`INSERT INTO users(id,email,display_name) VALUES('editor','editor@example.invalid','Editor');
    INSERT INTO site_memberships(id,user_id,business_id,website_id,role) VALUES('member','editor','daniels','daniels-main','editor');`);
  expect((await api(path,'editor',batch(entry))).status).toBe(403);
  expect((await run(batch({...entry,mobile:2}))).status).toBe(400);
  expect((await run(batch({...entry,received:'2025-03-10'}))).status).toBe(400);
  expect((await run(batch({...entry,topPages:[{path:'/private?email=test',clicks:1}]}))).status).toBe(400);
  expect((await run(batch(entry,{...entry,property:'https://caliviewbuilders.com/'}))).status).toBe(403);
  expect((await run(batch(entry,{...entry,property:'https://'+domain+'.example.org/'}))).status).toBe(403);
  expect((await run(batch({...entry,raw:'PII'}))).status).toBe(400);
  expect((await run({...batch(entry),confirmDomain:'other.org'})).status).toBe(409);
  expect(sqlite.prepare('SELECT count(*) n FROM provider_digests').get()?.n).toBe(0);
  expect((await run(batch(entry))).status).toBe(201);
  expect(await (await run(batch(entry))).json()).toEqual({duplicates:1,imported:0});
  expect((await run(batch({...entry,impressions:'3.1K'}))).status).toBe(409);
  const r=await (await api(base.replace('editor','measurements'))).json<{imports:{id:string}[]}>();
  expect(r.imports).toMatchObject([{payload:entry}]);
  const other='businesses/caliview/websites/caliview-main/studio/';
  expect(await (await api(other+'measurements')).json()).toMatchObject({imports:[]});
  expect((await snapshots(db,site,28)).channels).toEqual([]);
  const remove={action:'remove',id:r.imports[0].id,confirmDomain:domain};
  expect((await api(other+'digests',admin,{...remove,confirmDomain:'caliviewbuilders.com'})).status).toBe(404);
  expect((await run(remove)).status).toBe(200);
  expect((await run(remove)).status).toBe(404);
});
it('requires a connected, site-matched Clarity project before importing a weekly digest',async()=>{
  const {api,db}=mockSite();
  const run=(input:unknown)=>api(path,admin,batch(input));
  expect((await run(ms)).status).toBe(409);
  await connect(db,site,'clarity','pending',{property:ms.project}).run();
  expect((await run(ms)).status).toBe(409);
  await connect(db,site,'clarity','connected',{property:ms.project}).run();
  expect((await run({...ms,project:'another'})).status).toBe(409);
  expect((await run({...ms,errors:110})).status).toBe(400);
  expect((await run({...ms,end:'2026-03-08'})).status).toBe(400);
  expect((await run(ms)).status).toBe(201);
});
it('binds 28-day GA4 digests to verified streams and keeps them apart from API numbers',async()=>{
  const {api,db,sqlite}=mockSite();
  const run=(...reports:unknown[])=>api(path,admin,batch(...reports));
  const report={schema:1,kind:'ga4-period',property:'properties/12345',start:'2026-03-04',end:'2026-03-31',received:'2026-04-01',
    activeUsers:100,newUsers:83,engagementSeconds:27,events:815,
    changePercent:{activeUsers:0,newUsers:22.3,engagementSeconds:null,events:-4.5},
    topPages:[{title:'Example title',views:50,activeUsers:42,bounceRate:35.5}]};
  expect((await run(report)).status).toBe(409);
  await connect(db,site,'ga4','pending',{property:report.property}).run();
  expect((await run(report)).status).toBe(409);
  await connect(db,site,'ga4','connected',{property:report.property}).run();
  expect((await run({...report,property:'properties/9999'})).status).toBe(409);
  expect((await run({...report,start:'2026-03-05'})).status).toBe(400);
  expect((await run({...report,received:'2026-03-30'})).status).toBe(400);
  expect((await run({...report,topPages:[{...report.topPages[0],title:'customer@example.test'}]})).status).toBe(400);
  expect((await run({...report,mapping:'google-notice'})).status).toBe(400);
  expect((await run(entry,report)).status).toBe(201);
  expect((await run({...report,events:100})).status).toBe(409);
  expect(await (await run(report)).json()).toEqual({imported:0,duplicates:1});
  const result=await (await api(base.replace('editor','measurements'))).json<{imports:{id:string}[]}>();
  expect(result.imports).toMatchObject([{payload:report,mapping:'verified-stream'},{payload:entry}]);
  expect((await snapshots(db,site,28)).channels).toEqual([]);
  const other='businesses/caliview/websites/caliview-main/studio/';
  expect(await (await api(other+'measurements')).json()).toMatchObject({imports:[]});
  const removal={action:'remove',id:result.imports[0].id,confirmDomain:domain};
  expect((await api(other+'digests',admin,{...removal,confirmDomain:'caliviewbuilders.com'})).status).toBe(404);
  expect((await api(path,admin,removal)).status).toBe(200);
  expect(sqlite.prepare("SELECT count(*) n FROM website_report_history").get()?.n).toBe(1);
});
it('shows an owner-confirmed GA4 record without creating stream access and hides it when the domain changes',async()=>{
  const {api,db,sqlite}=mockSite();
  const data={schema:1,kind:'ga4-period',property:'properties/9876',start:'2026-02-01',end:'2026-02-28',received:'2026-03-04',
    activeUsers:42,newUsers:29,engagementSeconds:31,events:128,changePercent:{activeUsers:null,newUsers:null,engagementSeconds:null,events:null},topPages:[]};
  const id=crypto.randomUUID();
  const put=sqlite.prepare(`INSERT INTO owner_ga4_history(id,website_id,domain,property,period,received,payload,digest,imported_by,confirmed_at)
    VALUES(?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`);
  put.run(id,site,domain,data.property,data.start,data.received,JSON.stringify(data),'a'.repeat(64),'operator');
  expect(()=>put.run(crypto.randomUUID(),'caliview-main','caliviewbuilders.com',data.property,data.start,data.received,
    JSON.stringify(data),'a'.repeat(64),'operator')).toThrow();
  const read=async()=> (await api(base.replace('editor','measurements'))).json();
  expect(await read()).toMatchObject({imports:[{id,mapping:'owner-confirmed',payload:data}]});
  expect((await snapshots(db,site,28)).channels).toEqual([]);
  expect((await api(path,admin,batch(data))).status).toBe(409);
  sqlite.prepare("UPDATE websites SET canonical_domain=? WHERE id=?").run('changed.example',site);
  expect(await read()).toMatchObject({imports:[]});
  sqlite.prepare("UPDATE websites SET canonical_domain=? WHERE id=?").run(domain,site);
  expect((await api(path,admin,{action:'remove',confirmDomain:domain,id})).status).toBe(200);
  expect(await read()).toMatchObject({imports:[]});
});
