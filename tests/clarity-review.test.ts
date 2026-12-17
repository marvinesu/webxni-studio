import {it,expect} from 'vitest';
import {mockSite,base} from './sample-site';
import {clarityFile} from '../src/shared/clarity';
import {connect} from '../src/worker/providers';

const admin='user-webxni-admin',domain='danielslockkey.com',site='daniels-main';
const other='businesses/caliview/websites/caliview-main/studio/',endpoint=base.replace('editor','clarity-snapshots');
const entry={project:'sample01',domain,dashboard:'returned',visits:{sessions:21,users:20},citations:'unavailable',ai:{}};
const period={version:'3.0.0',captured:'2026-05-20T11:00:00.000Z',start:'2026-05-13',end:'2026-05-19'};
const body={action:'import',singleSite:true,confirmDomain:domain,report:{...period,entry}};
function fixture(){
  const x=mockSite();
  x.sqlite.exec(`INSERT INTO site_inventory(website_id,platform,domain_verified_at)
    VALUES('daniels-main','repository',CURRENT_TIMESTAMP),('caliview-main','wordpress',CURRENT_TIMESTAMP);`);
  return {...x,send:(data:unknown=body)=>x.api(endpoint,admin,data)};
}
it('binds an owner-reviewed snapshot to a verified project without granting API or tracking access',async()=>{
  const {api,send,sqlite}=fixture();
  expect((await api('portfolio?view=clarity','fixture-agent-owner')).status).toBe(403);
  expect((await api(endpoint,'fixture-agent-editor',body)).status).toBe(403);
  expect((await api('portfolio?view=models',admin,{action:'preferences',clarity:'admin@example.test'})).status).toBe(200);
  const list=await (await api('portfolio?view=clarity')).json<{account:string;sites:unknown[]}>();
  expect(list.account).toBe('admin@example.test');expect(list.sites.length).toBe(2);
  const response=await send();
  expect(response.status,await response.clone().text()).toBe(201);
  const {id}=await response.json<{id:string}>();
  expect(await (await send()).json()).toEqual({duplicate:true});
  const reading=await (await api(base.replace('editor','measurements'))).json();
  expect(reading).toMatchObject({channels:[],claritySnapshots:[{...period,id,entry}]});
  expect(JSON.stringify(reading)).not.toContain('admin@example.test');
  expect(await (await api(other+'measurements')).json()).toMatchObject({claritySnapshots:[]});
  expect(sqlite.prepare("SELECT * FROM site_connections WHERE provider='clarity'").all()).toHaveLength(0);
  expect(sqlite.prepare("SELECT * FROM site_credentials").all()).toHaveLength(0);
  expect((await api(other+'clarity-snapshots',admin,{...body,confirmDomain:'caliviewbuilders.com',report:{...period,
    entry:{...entry,domain:'caliviewbuilders.com'}}})).status).toBe(409);
  const remove={action:'remove',confirmDomain:domain,id};
  expect((await api(other+'clarity-snapshots',admin,{...remove,confirmDomain:'caliviewbuilders.com'})).status).toBe(404);
  expect((await send(remove)).status).toBe(200);expect((await send(remove)).status).toBe(404);
});
it('rejects sensitive, conflicting, unverifiable or improperly dated input',async()=>{
  const {send,db,sqlite}=fixture();
  const file={...period,format:'clarity-mcp.v1',reports:[entry]};
  expect(clarityFile.safeParse(file).success).toBe(true);
  expect(clarityFile.safeParse({...file,reports:[entry,entry]}).success).toBe(false);
  for(const values of [{entry:{...entry,recordings:[]}}, {entry:{...entry,visits:{ip:1234}}},
      {entry:{...entry,visits:{sessions:-1}}},{entry:{...entry,ai:{citations:4}}},{start:'2026-05-10'},{end:'2026-05-21'},{captured:'2199-09-01T01:00:00.000Z'}]){
    expect((await send({...body,report:{...body.report,...values}})).status).toBe(400);
  }
  expect((await send({...body,report:{...period,entry:{...entry,domain:'unrelated.example'}}})).status).toBe(403);
  expect((await send({...body,report:{...period,entry:{...entry,dashboard:'unavailable',visits:{}}}})).status).toBe(409);
  await connect(db,site,'clarity','connected',{property:'different01'}).run();
  expect((await send()).status).toBe(409);
  await connect(db,site,'clarity','disconnected').run();
  sqlite.prepare("UPDATE site_inventory SET observed=? WHERE website_id=?").run(JSON.stringify({observedClarity:'other'}),site);
  expect((await send()).status).toBe(409);
  sqlite.prepare('DELETE FROM site_permissions WHERE website_id=?').run(site);
  expect((await send()).status).toBe(403);
});

it('blocks conflicts in both directions before a live Data Export request or a snapshot can be saved',async()=>{
  const {send,api,env,sqlite,db}=fixture();
  let calls=0;
  env.PROVIDER_FETCH=async()=>{calls++;return Response.json([]);};
  const request={action:'clarity',project:'SAMPLE01',key:'synthetic-example-only'};
  sqlite.prepare("UPDATE site_inventory SET observed=? WHERE website_id='caliview-main'").run(JSON.stringify({observedClarity:'Sample01'}));
  expect((await send()).status).toBe(409);
  sqlite.prepare("UPDATE site_inventory SET observed=? WHERE website_id='caliview-main'").run('{}');
  expect((await send()).status).toBe(201);
  expect((await api(other+'connections',admin,request)).status).toBe(409);
  expect((await api(base.replace('editor','connections'),admin,{...request,project:'different01'})).status).toBe(409);
  expect(calls).toBe(0);
  await connect(db,site,'clarity','connected',{property:'sample01'}).run();
  await expect(async()=>connect(db,site,'clarity','connected',{property:'changed'}).run()).rejects.toThrow(/Clarity/);
  expect(sqlite.prepare('SELECT * FROM site_credentials').all()).toHaveLength(0);
});
