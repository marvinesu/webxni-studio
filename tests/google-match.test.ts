import {expect,it} from 'vitest';
import {database} from './database';
import type {GoogleMatches} from '../src/shared/google-match';
import {nonce,saveCredential} from '../src/worker/vault';
import {appScope,accountScope} from '../src/worker/providers';
import {scopes} from '../src/worker/google';
import {runScheduled} from '../src/worker/jobs';

const endpoint='portfolio?view=google',actor='fixture-agent-owner';
const host='alpha.example.com';
const clientId='123.apps.googleusercontent.com';
async function setup(){
  const {api,db,sqlite,env}=database();
  env.VAULT_KEY=nonce();
  await api('session',actor);
  sqlite.exec(`UPDATE websites SET canonical_domain='alpha.example.com' WHERE id='demo-alpha-main';
    UPDATE websites SET canonical_domain='beta.example.com' WHERE id='demo-beta-main';
    UPDATE websites SET canonical_domain='local.alpha.example.com' WHERE id='demo-alpha-secondary';
    INSERT INTO memberships(id,user_id,business_id,organization_id,role) VALUES ('extra','fixture-agent-owner','demo-beta','webxni','editor');
    INSERT INTO site_permissions(website_id,authorized_host,authorized_by) SELECT id,canonical_domain,'user-webxni-admin' FROM websites WHERE id LIKE 'demo-%';
    INSERT INTO provider_accounts(id,provider,actor) VALUES('private-grant','google','fixture-agent-owner');`);
  await db.batch([await saveCredential(env,appScope,'google',actor,{clientId,clientSecret:'private-app-secret'}),
    await saveCredential(env,accountScope('google',actor),'oauth',actor,{refresh:'private-refresh',client:clientId,accountId:'private-grant'})]);
  const flags={measurement:'G-9TEST12345',moved:false,denied:false,skipGsc:false,beforeWrite:()=>{},lookups:0};
  env.PROVIDER_FETCH=async(input,opts)=>{
    const uri=new URL(String(input));
    if(uri.host==='oauth2.googleapis.com')return Response.json({access_token:'private-access',scope:scopes.join(' ')});
    expect(new Headers(opts?.headers).get('authorization')).toBe('Bearer private-access');
    if(uri.pathname==='/webmasters/v3/sites')return flags.skipGsc?new Response('',{status:403}):Response.json({siteEntry:[
      {siteUrl:'sc-domain:'+host,permissionLevel:'siteOwner'},
      {siteUrl:'https://www.'+host+'/',permissionLevel:'siteRestrictedUser'},
      {siteUrl:'sc-domain:beta.example.com',permissionLevel:'siteFullUser'},
      {siteUrl:'https://'+host+'/private',permissionLevel:'siteOwner'},
      {siteUrl:'https://'+host+'/',permissionLevel:'siteUnverifiedUser'},
      {siteUrl:'sc-domain:example.com',permissionLevel:'other'}]});
    if(uri.pathname.endsWith('accountSummaries'))return Response.json({accountSummaries:[{propertySummaries:Array.from({length:13},(_,index)=>({
      property:'properties/'+(100+index),displayName:index===1?'Public match':'Unrelated name'}))}]});
    if(uri.pathname.endsWith('dataStreams')){
      flags.lookups++;
      if(uri.pathname.includes('/110/'))return new Response('',{status:403});
      const stream=uri.pathname.includes('/101/')&&!flags.moved?'https://'+host+'/':uri.pathname.includes('/102/')?'sc-domain:'+host:'https://beta.example.com/';
      return Response.json({dataStreams:[{webStreamData:{defaultUri:stream,measurementId:flags.measurement}},
        {webStreamData:{defaultUri:'https://other.example.org/',measurementId:'G-DIFFERENT'}},
        {webStreamData:{defaultUri:'https://'+host+'/private',measurementId:'G-NOTPUBLIC'}}]});
    }
    if(uri.pathname.endsWith('runReport')){
      if(flags.denied)return new Response('',{status:403});
      expect(JSON.parse(String(opts?.body)).dimensionFilter.filter.inListFilter.values).toEqual([host,'www.'+host]);
      flags.beforeWrite();
      return Response.json({rows:[{dimensionValues:[{value:'/home/?private=1'}],metricValues:[{value:'94'}]}]});
    }
    if(uri.pathname.endsWith('/query'))return Response.json({});
    throw Error('Unexpected request');
  };
  const scan=async(offset=0)=>await (await api(endpoint,actor,{action:'match',offset})).json() as GoogleMatches;
  const link=(proof:string,daily=true,user=actor)=>api(endpoint,user,{action:'link',proof,daily});
  const ga=async()=>(await scan()).matches.find(m=>m.provider==='ga4')!.proof;
  return {scan,link,api,flags,sqlite,env,ga};
}
it('keeps discovery owner scoped and read only, skips ambiguous URLs and filters unrelated and unverified properties',async()=>{
  const {scan,api,flags,sqlite}=await setup();
  expect((await api(endpoint,'fixture-agent-editor',{action:'match'})).status).toBe(403);
  const page=await scan();
  expect(page).toMatchObject({eligible:2,total:13,examined:12,next:12});
  expect(flags.lookups).toBe(12);
  expect(page.warnings).toHaveLength(1);
  expect(page.matches.filter(m=>m.site==='demo-alpha-main')).toHaveLength(3);
  expect(page.matches.filter(m=>m.site==='demo-alpha-secondary')).toHaveLength(1);
  expect(JSON.stringify(page)).not.toMatch(/private-|beta.example|Unrelated name|\/private/);
  expect(await scan(12)).toMatchObject({matches:[],next:null,examined:13});
  expect(sqlite.prepare("SELECT count(*) n FROM site_connections").get()?.n).toBe(0);
  flags.skipGsc=true;
  const partial=await scan();
  expect(partial.matches.map(m=>m.provider)).toEqual(['ga4']);
  expect(partial.warnings.join(' ')).toContain('Search Console');
});
it('binds the choice to the user and grant, rechecks streams and cannot replace an existing link',async()=>{
  const {ga,link,flags,sqlite,scan}=await setup();
  const proof=await ga();
  expect((await link(proof,true,'user-webxni-admin')).status).toBe(409);
  expect((await link(proof+'X')).status).toBe(409);
  flags.moved=true;
  expect((await link(proof)).status).toBe(409);
  flags.moved=false;flags.denied=true;
  expect((await link(proof)).status).toBe(502);
  expect(sqlite.prepare('SELECT count(*) n FROM site_connections').get()?.n).toBe(0);
  flags.denied=false;
  expect(await (await link(proof)).json()).toEqual({daily:true,empty:false});
  expect((await link(proof,false)).status).toBe(409);
  expect((await scan()).matches.some(m=>m.provider==='ga4')).toBe(false);
  const row=sqlite.prepare('SELECT * FROM measurement_history').get()!;
  expect(row).toMatchObject({website_id:'demo-alpha-main',property:'properties/101',period_days:28});
  expect(row.totals).toContain('"sessions":94');
  expect(row.segments).not.toContain('private');
  expect(sqlite.prepare('SELECT kind,interval_hours,enabled FROM site_schedules').get()).toMatchObject({kind:'sync-ga4',interval_hours:24,enabled:1});
});
it('rolls back all writes on a concurrent pause or changed grant',async()=>{
  for(const sql of ["INSERT INTO site_operations(website_id,state) VALUES('demo-alpha-main','paused')","DELETE FROM provider_accounts"]){
    const {ga,link,flags,sqlite}=await setup();
    const proof=await ga();
    flags.beforeWrite=()=>{sqlite.exec(sql);flags.beforeWrite=()=>{};};
    expect((await link(proof)).status).toBe(409);
    for(const table of ['measurement_history','site_connections','site_schedules'])expect(sqlite.prepare('SELECT count(*) n FROM '+table).get()?.n).toBe(0);
  }
});
it('runs an approved daily refresh, leaves one-time links unscheduled, and stops on disconnect',async()=>{
  const {scan,link,api,env,sqlite}=await setup();
  const {matches}=await scan();
  const search=matches.find(m=>m.provider==='gsc'&&m.site==='demo-alpha-main')!;
  expect(await (await link(search.proof,false)).json()).toEqual({daily:false,empty:true});
  expect((await link(matches.find(m=>m.provider==='ga4')!.proof)).status).toBe(200);
  sqlite.exec('UPDATE site_schedules SET next_run=unixepoch()-1');
  await runScheduled(env);
  expect(sqlite.prepare('SELECT kind,state,trigger_type FROM agent_runs').all()).toEqual([{kind:'sync',state:'completed',trigger_type:'scheduled'}]);
  expect((await api('businesses/demo-alpha/websites/demo-alpha-main/studio/connections',actor,{action:'disconnect',provider:'ga4',confirm:true})).status).toBe(200);
  expect(sqlite.prepare('SELECT count(*) n FROM site_schedules WHERE enabled=1').get()?.n).toBe(0);
});

it('compares only measurement IDs on matching HTTPS streams, binds the review and holds refresh on drift',async()=>{
  const {scan,flags,link,sqlite,api}=await setup();
  const observed=(tag:string)=>sqlite.prepare("UPDATE site_inventory SET observed=json_set(observed,'$.observedTag',?) WHERE website_id='demo-alpha-main'").run(tag);
  sqlite.exec("INSERT INTO site_inventory(website_id,platform) VALUES('demo-alpha-main','repository') ON CONFLICT DO NOTHING");
  observed('GTM-A12345');
  const first=(await scan()).matches.find(m=>m.provider==='ga4')!;
  expect(first.web).toEqual({ids:['G-9TEST12345'],observed:null,check:'unknown'});
  observed('G-SOMETAG456');
  const other=(await scan()).matches.find(m=>m.provider==='ga4')!;
  expect(other.web).toMatchObject({observed:'G-SOMETAG456',check:'different'});
  expect(JSON.stringify(other)).not.toMatch(/G-DIFFERENT|G-NOTPUBLIC/);
  expect((await link(first.proof)).status).toBe(409);
  const manual={action:'property',provider:'ga4',property:other.property};
  const root='businesses/demo-alpha/websites/demo-alpha-main/studio/';
  expect((await api(root+'connections',actor,manual)).status).toBe(409);
  observed('G-9TEST12345');
  const pick=(await scan()).matches.find(m=>m.provider==='ga4')!;
  expect(pick.web?.check).toBe('matches');
  flags.measurement='G-ANOTHER123';
  expect((await link(pick.proof)).status).toBe(409);
  flags.measurement='G-9TEST12345';
  expect((await link(pick.proof,false)).status).toBe(200);
  const stored=JSON.parse(String(sqlite.prepare("SELECT public_config FROM site_connections WHERE provider='ga4'").get()?.public_config));
  expect(stored).toMatchObject({measurementIds:flags.measurement,tagCheck:'matches'});
  expect(stored.streamHash).toHaveLength(64);
  expect((await api(root+'connections',actor,manual)).status).toBe(409);
  flags.measurement='G-ANOTHER123';
  const sync=await api(root+'measurements',actor,{action:'sync',provider:'ga4',days:7});
  expect(sync.status).toBe(409);
  expect(sqlite.prepare("SELECT state,last_error FROM site_connections WHERE provider='ga4'").get()).toMatchObject({
    state:'error',last_error:expect.stringContaining('measurement IDs changed')});
  expect(sqlite.prepare('SELECT count(*) n FROM measurement_history').get()?.n).toBe(1);
});
it('keeps the single-site connection empty when Google refuses the first report',async()=>{
  const {api,flags,sqlite}=await setup();
  const route='businesses/demo-alpha/websites/demo-alpha-main/studio/connections',manual={action:'property',provider:'ga4',property:'properties/101'};
  flags.denied=true;
  expect((await api(route,actor,manual)).status).toBe(502);
  expect(sqlite.prepare('SELECT count(*) n FROM site_connections').get()?.n).toBe(0);
  flags.denied=false;
  expect((await api(route,actor,manual)).status).toBe(200);
  expect(sqlite.prepare("SELECT state FROM site_connections WHERE provider='ga4'").get()?.state).toBe('connected');
});
