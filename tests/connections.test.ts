import {it,expect} from 'vitest';
import {canPublish} from '../src/worker/policy';
import {generateKeyPairSync} from 'node:crypto';
import {database} from './database';
import {nonce} from '../src/worker/vault';
import {clarityMetrics} from '../src/worker/measurements';
import {propertyMatches,scopes} from '../src/worker/google';
import {appJwt} from '../src/worker/github-app';
import {decodeJwt} from 'jose';

const site='businesses/daniels/websites/daniels-main/studio/';
const connect=site+'connections';
const admin='user-webxni-admin';
const host='danielslockkey.com';
const client={action:'google-client',clientId:'123-site.apps.googleusercontent.com',clientSecret:'fake-oauth-secret'};
function configure(){
  const app=database();
  app.env.VAULT_KEY=nonce();
  const post=(body:unknown)=>app.api(connect,admin,body);
  return {...app,post};
}
it('requests exact read scopes with PKCE, atomically consumes consent, binds an authorized site, redacts tokens',async()=>{
  const {api,sqlite,env,post}=configure();
  expect((await post(client)).status).toBe(200);
  const {url}=await (await post({action:'oauth'})).json<{url:string}>();
  const redirect=new URL(url);
  expect(redirect.host).toBe('accounts.google.com');
  const params=redirect.searchParams;
  expect(params.get('code_challenge_method')).toBe('S256');
  expect(params.get('scope')?.split(' ')).toEqual(scopes);
  expect(url).not.toContain(client.clientSecret);
  let gets=0;
  env.PROVIDER_FETCH=async(input,opts)=>{
    const url=new URL(String(input));
    expect(opts?.redirect).toBe('manual');
    if(url.hostname==='oauth2.googleapis.com'){
      const body=opts?.body as URLSearchParams;
      if(body.has('code'))expect(body.get('code_verifier')).toHaveLength(64);
      return Response.json({refresh_token:'hidden-refresh',access_token:'hidden-access',scope:scopes.join(' ')});
    }
    if(url.href==='https://openidconnect.googleapis.com/v1/userinfo'){
      expect(new Headers(opts?.headers).get('authorization')).toBe('Bearer hidden-access');
      return Response.json({email:params.get('login_hint')?.toUpperCase(),email_verified:true});
    }
    if(url.pathname==='/webmasters/v3/sites')return Response.json({siteEntry:[
      {siteUrl:'sc-domain:'+host,permissionLevel:'siteOwner'},{siteUrl:'sc-domain:elsewhere.test',permissionLevel:'siteOwner'}]});
    if(url.pathname.endsWith('accountSummaries'))return Response.json({accountSummaries:[{propertySummaries:[{property:'properties/7',displayName:'Demo'}]}]});
    if(url.pathname.endsWith('dataStreams'))return Response.json({dataStreams:[{webStreamData:{defaultUri:'https://elsewhere.test/'}}]});
    if(url.pathname.endsWith('/query')){
      gets++;
      const body=JSON.parse(String(opts?.body));
      expect(body.dimensionFilterGroups[0].filters[0].expression).toContain('danielslockkey\\.com');
      return Response.json({rows:[{keys:['https://'+host+'/?private=1','lock','mobile','US'],clicks:4,impressions:52,ctr:4/52,position:4.6}]});
    }
    throw Error('Unexpected request');
  };
  const callback='integrations/google/callback?state='+params.get('state')+'&code=example';
  expect((await api(callback)).status).toBe(303);
  expect((await api(callback)).status).toBe(409);
  expect(await (await api(connect)).json()).toMatchObject({googleIdentity:true,expectedGoogle:params.get('login_hint')});
  const list=await post({action:'properties'});
  expect(await list.json()).toMatchObject({gsc:['sc-domain:'+host],ga4:[{id:'properties/7'}]});
  expect((await post({action:'property',provider:'ga4',property:'properties/7'})).status).toBe(409);
  expect((await post({action:'property',provider:'gsc',property:'sc-domain:elsewhere.test'})).status).toBe(403);
  expect((await post({action:'property',provider:'gsc',property:'sc-domain:'+host})).status).toBe(200);
  expect(gets).toBe(2);
  const metrics=await (await api(site+'measurements?days=28')).json();
  expect(metrics).toMatchObject({channels:[{provider:'gsc',totals:{clicks:4},segments:[{path:'/'}]}]});
  expect(JSON.stringify(metrics)).not.toContain('private=1');
  expect(JSON.stringify(sqlite.prepare('SELECT * FROM site_credentials').all())).not.toMatch(/hidden-|fake-oauth-secret/);
  expect((await api('businesses/caliview/websites/caliview-main/studio/measurements')).status).toBe(200);
  expect(propertyMatches('sc-domain:builders.com','caliviewbuilders.com')).toBe(false);
});
it('limits Clarity to matching URL aggregates and strips sensitive URL components',async()=>{
  const {post,env,api}=configure();
  const body=[{metricName:'Traffic',information:[
    {URL:'https://'+host+'/services/?token=secret',Device:'Mobile',totalSessionCount:'78',name:'private'},
    {URL:'https://badsite.test/',totalSessionCount:'999'}]}];
  expect(clarityMetrics(body,host)).toEqual({totals:{observedPaths:1},segments:[{path:'/services/',metric:'Traffic',device:'Mobile',totalSessionCount:78}]});
  expect(()=>clarityMetrics(body,'other.com')).toThrow('no matching');
  env.PROVIDER_FETCH=async(input)=>{expect(String(input)).toContain('dimension1=URL');return Response.json(body);};
  const key='example-clarity-secret';
  const res=await post({action:'clarity',key,project:'sample01'});
  expect(res.status).toBe(200);
  expect(await res.text()).not.toContain(key);
  const metrics=await (await api(site+'measurements?days=7')).json();
  expect(metrics).toMatchObject({channels:[{provider:'clarity',days:3}]});
  expect(JSON.stringify(metrics)).not.toContain('secret');
  expect((await api(site+'measurements',admin,{action:'sync',provider:'clarity',days:28})).status).toBe(400);
});
it('scopes installation registration to the initiating administrator and signs GitHub app JWTs',async()=>{
  const {post,sqlite}=configure();
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const jwt=await appJwt({id:'101',slug:'test',pem:privateKey.export({type:'pkcs1',format:'pem'}).toString()});
  expect(decodeJwt(jwt).iss).toBe('101');
  const payload=await (await post({action:'github-manifest'})).json<{url:string;manifest:{public:boolean;default_permissions:Record<string,string>}}>();
  expect(payload.manifest.public).toBe(false);
  expect(payload.manifest.default_permissions).not.toHaveProperty('administration');
  const state=new URL(payload.url).searchParams.get('state')!;
  expect(state.length).toBe(43);
  expect(JSON.stringify(sqlite.prepare('SELECT * FROM oauth_requests').all())).not.toContain(state);
});
it('uses an exact WordPress root, no credential forwarding, checks account capabilities',async()=>{
  const {env,post,api}=configure();
  const request={action:'wordpress',host,username:'writer',password:'123456789012345678901234'};
  expect((await post({...request,host:'attacker.test'})).status).toBe(400);
  env.PROVIDER_FETCH=async(input,opts)=>{
    const url=new URL(String(input));expect(url.host).toBe(host);expect(opts?.redirect).toBe('manual');
    const auth=new Headers(opts?.headers).get('authorization');
    if(url.pathname==='/wp-json/'){
      expect(auth).toBeNull();
      return Response.json({namespaces:['wp/v2'],url:url.origin,home:url.origin,authentication:{'application-passwords':{}}});
    }
    expect(auth).toContain('Basic ');
    if(url.pathname.endsWith('users/me'))return Response.json({id:18,capabilities:{edit_posts:true}});
    return Response.json([{id:17,title:{raw:'Demo'},slug:'demo',status:'draft',link:'https://'+host+'/?p=17',modified_gmt:'2026-12-01'}]);
  };
  expect((await post(request)).status).toBe(200);
  expect((await api(site+'wordpress?type=pages')).status).toBe(403);
  expect(await (await api(site+'wordpress?type=posts')).json()).toMatchObject({items:[{id:17,title:'Demo'}]});
});
it('never grants live writes to preview or a local workspace',()=>{
  expect(canPublish({APP_ENV:'preview',PROVIDER_FETCH:fetch})).toBe(false);
  expect(canPublish({APP_ENV:'development'})).toBe(false);
  expect(canPublish({APP_ENV:'test'})).toBe(false);
  expect(canPublish({APP_ENV:'production'})).toBe(true);
});
it('distinguishes Hostinger account discovery from an explicitly confirmed maintenance change',async()=>{
  const {post,env}=configure();let toggled=false;
  env.PROVIDER_FETCH=async(input,opts)=>{
    const url=new URL(String(input));expect(url.hostname).toBe('developers.hostinger.com');
    if(url.pathname.endsWith('/websites'))return Response.json({data:[{domain:host,username:'qa'}]});
    if(url.pathname.endsWith('/installations'))return Response.json([{domain:host,username:'qa',id:9,url:'https://'+host+'/'}]);
    if(url.pathname.endsWith('/status'))return Response.json({status:toggled?'enabled':'disabled'});
    if(url.pathname.endsWith('/toggle')){expect(opts?.method).toBe('PATCH');toggled=JSON.parse(String(opts?.body)).enabled;return new Response(null,{status:204});}
    throw Error();
  };
  expect((await post({action:'hostinger',key:'hostinger-example-token'})).status).toBe(200);
  expect((await post({action:'maintenance',confirm:'other.com',enabled:true})).status).toBe(403);
  expect(toggled).toBe(false);
  expect((await post({action:'maintenance',confirm:host,enabled:true})).status).toBe(200);
  expect(toggled).toBe(true);
});

it('verifies Google email before replacing a grant, rejects extra scopes and consumes a mismatch only once',async()=>{
  const {api,env,sqlite,post}=configure();
  await post(client);
  const wrong='wrong-account@example.invalid';
  let mail='',expected='',verified=true,extra=false;
  env.PROVIDER_FETCH=async input=>{
    if(String(input)==='https://oauth2.googleapis.com/token')return Response.json({
      refresh_token:'sensitive-refresh',access_token:'sensitive-token',
      scope:scopes.map(s=>s.endsWith('userinfo.email')?'email':s).join(' ')+(extra?' https://www.googleapis.com/auth/analytics.edit':'')});
    expect(String(input)).toBe('https://openidconnect.googleapis.com/v1/userinfo');
    return Response.json({email:mail||expected,email_verified:verified});
  };
  async function callback(){
    const redirect=new URL((await (await post({action:'oauth'})).json<{url:string}>()).url);
    expected=redirect.searchParams.get('login_hint')!;
    return 'integrations/google/callback?state='+redirect.searchParams.get('state')+'&code=example';
  }
  const initial=await api(await callback());
  expect(initial.headers.get('location')).toContain('google=connected');
  const grant=()=>sqlite.prepare('SELECT id,metadata FROM provider_accounts').get();
  const before=grant();
  expect(before).toBeDefined();
  mail=wrong;
  const mismatch=await callback();
  const response=await api(mismatch);
  expect(response.headers.get('location')).toContain('google=account-mismatch');
  expect(response.headers.get('location')).not.toContain(wrong);
  expect((await api(mismatch)).status).toBe(409);
  verified=false;mail='';
  expect((await api(await callback())).headers.get('location')).toContain('account-mismatch');
  verified=true;extra=true;
  expect((await api(await callback())).status).toBe(409);
  expect(grant()).toEqual(before);
  expect(JSON.stringify(sqlite.prepare("SELECT * FROM audit_events WHERE action='google.consent'").all())).not.toMatch(/sensitive|wrong-account/);
  expect(sqlite.prepare("SELECT count(*) n FROM audit_events WHERE action='google.consent'").get()?.n).toBe(1);
});

it('keeps a sync from writing after the owner disconnects or replaces the source',async()=>{
  for(const change of ['disconnected','replacement']){
    const {post,env,sqlite,api}=configure();
    const data=[{metricName:'Traffic',information:[{URL:'https://'+host+'/',totalSessionCount:'4'}]}];
    env.PROVIDER_FETCH=async()=>Response.json(data);
    expect((await post({action:'clarity',key:'example-clarity-secret',project:'sample01'})).status).toBe(200);
    const original=sqlite.prepare('SELECT id,segments FROM measurement_history').all();
    const database=env.WEBXNI_DB!;
    const batch=database.batch.bind(database);
    env.PROVIDER_FETCH=async()=>{
      database.batch=async statements=>{
        database.batch=batch;
        if(change==='disconnected')sqlite.exec("UPDATE site_connections SET state='disconnected',public_config='{}' WHERE provider='clarity'");
        else sqlite.exec("UPDATE site_connections SET public_config=json_object('property','replacement') WHERE provider='clarity'");
        return batch(statements);
      };
      return Response.json(data);
    };
    data[0].information[0].totalSessionCount='18';
    const result=await api(site+'measurements',admin,{action:'sync',provider:'clarity',days:3});
    expect(result.status).toBe(409);
    expect(sqlite.prepare('SELECT id,segments FROM measurement_history').all()).toEqual(original);
    expect(sqlite.prepare("SELECT state,public_config,last_error FROM site_connections WHERE provider='clarity'").get()).toEqual({
      state:change==='disconnected'?'disconnected':'connected',
      public_config:change==='disconnected'?'{}':'{"property":"replacement"}',last_error:null});
  }
});
