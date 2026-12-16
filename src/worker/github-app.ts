import {SignJWT,importPKCS8} from 'jose';
import {z} from 'zod';
import {requireAccess,audit,rate,digest,fail,type Session} from './policy';
import {appScope,bearer,originFor,remote} from './providers';
import {credential,nonce,seal,unseal,saveCredential} from './vault';
import {context,active,network,type SiteContext} from './sites';
import type {Env} from './router';

export const githubCallback='/api/integrations/github/callback';
export const appPermissions={contents:'write',pull_requests:'write',actions:'read',checks:'read',statuses:'read',metadata:'read'} as const;
const api='https://api.github.com';
export type AppKey={id:string;pem:string;slug:string};
export const ghHeaders=(token:string)=>({...bearer(token),accept:'application/vnd.github+json',
  'user-agent':'WebXNI-Studio','x-github-api-version':'2022-11-28'});
const lengthDER=(n:number)=>n<128?[n]:n<=255?[129,n]:[130,n>>8,n&255];
function pkcs8(pem:string){
  if(pem.startsWith('-----BEGIN PRIVATE KEY-----'))return pem;
  if(!pem.startsWith('-----BEGIN RSA PRIVATE KEY-----'))fail(400,'Use a GitHub App PEM key');
  const key=Array.from(atob(pem.replace(/-----[^-]+-----|\s/g,'')),x=>x.charCodeAt(0));
  if(key.length<500||key.length>8192)fail(400,'Invalid key size');
  const content=[2,1,0,48,13,6,9,42,134,72,134,247,13,1,1,1,5,0,4,...lengthDER(key.length),...key];
  const encoded=btoa(String.fromCharCode(48,...lengthDER(content.length),...content));
  return '-----BEGIN PRIVATE KEY-----\n'+encoded+'\n-----END PRIVATE KEY-----';
}
export async function appJwt(app:AppKey) {
  const key=await importPKCS8(pkcs8(app.pem),'RS256');
  const now=Math.floor(Date.now()/1000);
  return new SignJWT({}).setProtectedHeader({alg:'RS256'}).setIssuer(app.id)
    .setIssuedAt(now-60).setExpirationTime(now+480).sign(key);
}
export async function appManifest(c:SiteContext) {
  requireAccess(c.admin);
  const origin=originFor(c.env,c.request),state=nonce(),hash=await digest(state);
  if(await credential(c.env,appScope,'github'))fail(409,'An app is already registered for this environment.');
  await rate(c.db,'github-app:'+c.user,5,600);
  await c.db.prepare(`INSERT INTO oauth_requests(state_hash,website_id,user_id,provider,sealed,expires_at)
    VALUES(?,?,?,'github',?,unixepoch()+900)`)
    .bind(hash,c.id,c.user,await seal(c.env,c.id,'github:'+hash,{origin})).run();
  return {url:'https://github.com/settings/apps/new?state='+state,manifest:{
    name:'WebXNI Studio '+(c.env.APP_ENV==='production'?'Live ':'QA ')+state.slice(0,6),
    url:origin,hook_attributes:{active:false},redirect_url:origin+githubCallback,
    setup_url:origin+'/?setup=1&site='+c.id,public:false,default_permissions:appPermissions,
    default_events:[],description:'Prepare and review website pull requests in WebXNI Studio.'}};
}
export async function registerGithub(c:SiteContext,app:AppKey) {
  requireAccess(c.admin);
  const jwt=await appJwt(app);
  const checked=await remote<{id:number;slug:string;permissions:Record<string,string>}>(c.env,'GitHub App',api+'/app',{headers:ghHeaders(jwt)});
  if(String(checked.id)!==app.id||!/^[-a-z0-9]{1,80}$/.test(checked.slug))fail(400,'Verify the App ID and key');
  for(const [name,level]of Object.entries(checked.permissions??{})){
    if(level!=='none'&&appPermissions[name as keyof typeof appPermissions]!==level)
      fail(409,'The app has unexpected permissions. Use the requested scopes for this environment.');
  }
  if(!Object.entries(appPermissions).every(([permission,level])=>checked.permissions[permission]===level))fail(409,'Required repository permissions are missing.');
  await c.db.batch([await saveCredential(c.env,appScope,'github',c.user,{...app,slug:checked.slug}),
    audit(c.db,c.b,c.user,'github.app','website',c.id,{appId:app.id})]);
  return 'https://github.com/apps/'+checked.slug+'/installations/new';
}
export async function githubFinish(request:Request,env:Env,session:Session) {
  const db=env.WEBXNI_DB!,url=new URL(request.url);
  const state=z.string().regex(/^[\w-]{43}$/).parse(url.searchParams.get('state'));
  const code=z.string().regex(/^[\w-]{8,250}$/).parse(url.searchParams.get('code'));
  const hash=await digest(state);
  const row=await db.prepare(`DELETE FROM oauth_requests WHERE user_id=? AND provider='github' AND state_hash=? AND expires_at>unixepoch()
      RETURNING website_id,sealed`).bind(session.userId,hash).first<{website_id:string;sealed:string}>();
  if(!row)fail(409,'Restart the GitHub application setup');
  const b=await db.prepare('SELECT business_id FROM websites WHERE id=?').bind(row.website_id).first<string>('business_id');
  if(!b)fail(404,'Website missing');
  const c=await context(request,env,session,b,row.website_id);
  active(c.site);requireAccess(c.admin);
  const prior=await unseal<{origin:string}>(env,c.id,'github:'+hash,row.sealed);
  requireAccess(prior.origin===originFor(env,request));
  if(await credential(env,appScope,'github'))fail(409,'An app was already registered.');
  const result=await remote<{id:number;pem:string;slug:string}>(env,'GitHub App registration',api+'/app-manifests/'+code+'/conversions',
    {method:'POST',headers:{accept:'application/vnd.github+json','user-agent':'WebXNI-Studio'}});
  const location=await registerGithub(c,{id:String(result.id),pem:result.pem,slug:result.slug});
  return new Response(null,{status:303,headers:{location,'referrer-policy':'no-referrer','cache-control':'no-store'}});
}
export async function installation(c:SiteContext,write=false) {
  network(c.site);
  const repo=c.site.repository_full_name;
  if(!/^[\w-]+\/[a-zA-Z0-9_][\w.-]+$/.test(repo))fail(409,'An approved repository is required');
  const app=await credential<AppKey>(c.env,appScope,'github');
  if(!app)fail(409,'Install the GitHub App for this environment first.');
  const headers=ghHeaders(await appJwt(app));
  const url=api+'/repos/'+repo;
  const install=await remote<{id:number;repository_selection:string;account:{login:string};app_id:number;suspended_at:string|null}>(
    c.env,'GitHub installation',url+'/installation',{headers});
  if(install.repository_selection!=='selected'||String(install.app_id)!==app.id||install.suspended_at||install.account.login.toLowerCase()!==repo.split('/')[0].toLowerCase())
    fail(403,'Choose only selected repositories and verify this installation.');
  const token=await remote<{token:string;repositories?:{full_name:string}[]}>(c.env,'GitHub repository grant',
    api+'/app/installations/'+install.id+'/access_tokens',{method:'POST',headers,body:JSON.stringify({
      repositories:[repo.split('/')[1]],permissions:write?appPermissions:{...appPermissions,contents:'read',pull_requests:'read'}})});
  if(!token.token)fail(403,'No GitHub repository token returned.');
  const auth=ghHeaders(token.token);
  const visible=token.repositories??(await remote<{repositories:{full_name:string}[]}>(c.env,'Installation scope',
    api+'/installation/repositories?per_page=2',{headers:auth})).repositories;
  if(visible?.length!==1||visible[0].full_name.toLowerCase()!==repo.toLowerCase())fail(403,'Repository grant mismatch');
  return {repo,url,installId:install.id,auth,request:<T>(path:string,method='GET',data?:unknown,limit?:number)=>{
    if(!path.startsWith('/')||path.includes('..')||(!write&&method!=='GET'))fail(403,'Repository operation denied');
    return remote<T>(c.env,'GitHub',url+(path==='/'?'':path),{method,headers:auth,body:data===undefined?undefined:JSON.stringify(data)},limit);
  }};
}
