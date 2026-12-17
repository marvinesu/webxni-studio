import {expect,it} from 'vitest';
import {mockSite,base} from './sample-site';
import {nonce,saveCredential} from '../src/worker/vault';
import {connect,appScope,accountScope} from '../src/worker/providers';
import type {TargetList} from '../src/shared/keywords';
const endpoint=base.replace('/editor','/keywords'),site='daniels-main',actor='user-webxni-admin';
const add={action:'add',keyword:'lock repairs',location:'Test City',path:'/repairs/'};
const property='sc-domain:danielslockkey.com',accountId='test-grant';
function setup(){
  const fixture=mockSite(),{api,sqlite}=fixture;
  sqlite.exec(`INSERT INTO users(id,email,display_name) VALUES('rev','review@example.invalid','Reviewer'),('edit','editor@example.invalid','Editor');
    INSERT INTO site_memberships(id,user_id,business_id,website_id,role) VALUES('qa-1','edit','daniels','daniels-main','editor'),('qa-2','rev','daniels','daniels-main','reviewer')`);
  const create=async()=>{
    const added=await api(endpoint,'edit',add);
    expect(added.status).toBe(201);
    return (await added.json<{id:string}>()).id;
  };
  const list=async(days=28)=>(await api(endpoint+'?days='+days,'rev')).json<TargetList>();
  async function link(){
    const {db,env}=fixture;
    env.VAULT_KEY=nonce();
    const client='test.apps.googleusercontent.com';
    await db.batch([
      db.prepare("INSERT INTO provider_accounts(id,actor,provider) VALUES(?,?,'google')").bind(accountId,actor),
      await saveCredential(env,appScope,'google',actor,{clientId:client,clientSecret:'fiction'}),
      await saveCredential(env,accountScope('google',actor),'oauth',actor,{accountId,client,refresh:'fiction'}),
      connect(db,site,'gsc','connected',{property,accountId}),
    ]);
  }
  return {...fixture,list,create,link};
}

it('scopes keyword management to its site, denies unsafe paths, keeps history and enforces roles',async()=>{
  const {api,create,list}=setup();
  expect((await api(endpoint,'rev',add)).status).toBe(403);
  for(const path of ['https://another.example/','/admin/','/user/?x=1','//another.example/','/other.html','/login/'])
    expect((await api(endpoint,'edit',{...add,path})).status).toBe(400);
  const id=await create();
  expect((await api(endpoint,'edit',{...add,keyword:'Lock Repairs'})).status).toBe(409);
  expect(await list()).toMatchObject({connected:false,targets:[{id,active:1,current:null}]});
  const sync={action:'sync',id,days:28};
  expect((await api(endpoint,'edit',sync)).status).toBe(403);
  expect((await api(endpoint,actor,sync)).status).toBe(409);
  expect((await api(endpoint.replace('daniels/websites/daniels-main','gabis/websites/gabis-main'),actor,{action:'archive',id})).status).toBe(404);
  expect((await api(endpoint,'edit',{action:'archive',id})).status).toBe(200);
  expect((await list()).targets[0].active).toBe(0);
  expect((await api(endpoint,'edit',{action:'restore',id})).status).toBe(200);
  expect((await list()).targets[0].active).toBe(1);
  expect((await api('businesses/daniels/seo/keywords','edit',{websiteId:site,keyword:'fiction',targetUrl:'https://user@danielslockkey.com/'})).status).toBe(400);
});

it('filters the exact search query and page, deduplicates daily reads and separates device, country, time and property',async()=>{
  const {api,db,env,create,list,link,sqlite}=setup();
  const id=await create();
  await link();
  let empty=false,moved=false;
  const sync=(days=28)=>api(endpoint,actor,{action:'sync',id,days});
  env.PROVIDER_FETCH=async(url,init)=>{
    if(new URL(String(url)).hostname==='oauth2.googleapis.com')return Response.json({access_token:'fiction'});
    expect(String(url)).toContain('sites/sc-domain%3Adanielslockkey.com/searchAnalytics/query');
    const data=JSON.parse(String(init?.body));
    expect(data.dimensionFilterGroups[0].filters).toEqual([
      {dimension:'page',operator:'includingRegex',expression:'^https://(www\\.)?danielslockkey\\.com/repairs/([?]|$)'},
      {dimension:'query',operator:'equals',expression:'lock repairs'}
    ]);
    if(moved)await connect(db,site,'gsc','connected',{property:'sc-domain:other.test',accountId}).run();
    if(empty)return Response.json({});
    const item={clicks:8,impressions:100,position:5.4,ctr:.08};
    return Response.json({rows:data.dimensions.length?[
      {...item,keys:['https://danielslockkey.com/repairs/','lock repairs','MOBILE','usa']},
      {...item,keys:['https://other.test/repairs/','lock repairs','MOBILE','mex']},
      {...item,keys:['https://danielslockkey.com/repairs/','unrelated','DESKTOP','gbr']}
    ]:[item]});
  };
  expect((await sync()).status).toBe(200);
  expect((await sync()).status).toBe(200);
  expect(sqlite.prepare('SELECT count(*) n FROM seo_keyword_snapshots').get()?.n).toBe(1);
  const report=(await list()).targets[0];
  expect(report.current).toMatchObject({position:5.4,impressions:100,clicks:8,ctr:.08,property});
  expect(report.current?.segments).toEqual([{country:'usa',device:'MOBILE',clicks:8,impressions:100,position:5.4}]);
  expect(report.previous).toBeNull();
  expect((await list(7)).targets[0].current).toBeNull();
  empty=true;
  expect((await sync(7)).status).toBe(200);
  expect((await list(7)).targets[0].current).toMatchObject({position:null,impressions:null,clicks:null});
  moved=true;
  expect((await sync(90)).status).toBe(409);
  expect((await list()).targets[0].current).toBeNull();
  expect(sqlite.prepare('SELECT count(*) n FROM seo_keyword_snapshots').get()?.n).toBe(2);
  const legacy=await(await api('businesses/daniels/seo/keywords',actor)).json<{keywords:{position:number|null}[]}>();
  expect(legacy.keywords[0].position).toBeNull();
});
