import type {WebEvidence} from '../shared/google-match';
import { base64url } from 'jose';
import {z} from 'zod';
import {audit,digest,fail,requireAccess,rate,type Session} from './policy';
import {accountScope, appScope, bearer, originFor, remote} from './providers';
import type {Env} from './router';
import {credential, forget, nonce, saveCredential, seal, unseal} from './vault';
import {active,context,type SiteContext} from './sites';
import {hostKey,inScope,publicDomain} from './public-site';

export const googleCallback='/api/integrations/google/callback';
const readScopes=['https://www.googleapis.com/auth/webmasters.readonly','https://www.googleapis.com/auth/analytics.readonly'];
const emailScope='https://www.googleapis.com/auth/userinfo.email';
export const scopes=[...readScopes,'openid',emailScope];
const googleClient=z.object({clientId:z.string().trim().regex(/^[\w-]+\.apps\.googleusercontent\.com$/),clientSecret:z.string().trim().min(12).max(350)}).strict();
const oauth=z.object({access_token:z.string().min(1),refresh_token:z.string().optional(),scope:z.string().optional()});
export const configSchema=googleClient;
interface TokenRecord {refresh:string;client:string;accountId:string;identity?:string}
const config=async(env:Env)=>{
  const client=await credential<z.infer<typeof googleClient>>(env,appScope,'google');
  if(!client)fail(409,'The administrator needs to configure Google OAuth first');
  return client;
};
const token=async(env:Env,fields:Record<string,string>)=>{
  const client=await config(env);
  const body=new URLSearchParams({client_id:client.clientId,client_secret:client.clientSecret,...fields});
  const response=await remote(env,'Google authorization','https://oauth2.googleapis.com/token',{method:'POST',body,headers:{'content-type':'application/x-www-form-urlencoded'}});
  const parsed=oauth.safeParse(response);
  if(!parsed.success)fail(502,'Google authorization could not be verified');
  const granted=parsed.data.scope?.trim().split(/\s+/).map(s=>s==='email'?emailScope:s);
  // Fresh connections must identify the consenting account. Previously granted
  // read-only tokens can still refresh without an extra data permission.
  const required=fields.grant_type==='authorization_code'?scopes:readScopes;
  if(granted && (!required.every(s=>granted.includes(s))||granted.some(s=>!scopes.includes(s))))
    fail(409,'Allow email verification and read-only Search Console and Analytics access.');
  return parsed.data;
};
export async function googleStart(c:SiteContext){
  requireAccess(c.owner);
  const {db,user,env,id}=c,client=await config(env);
  const redirect=originFor(env,c.request)+googleCallback;
  await rate(db,'oauth:'+user,8,600);
  const state=nonce(),hash=await digest(state),verifier=nonce(48);
  const challenge=base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
  await db.prepare(`INSERT INTO oauth_requests(state_hash,website_id,user_id,provider,sealed,expires_at)
    VALUES(?,?,?,'google',?,unixepoch()+600)`)
    .bind(hash,id,user,await seal(env,id,'google:'+hash,{verifier,redirect})).run();
  const params=new URLSearchParams({client_id:client.clientId,redirect_uri:redirect,response_type:'code',
    access_type:'offline',prompt:'consent select_account',scope:scopes.join(' '),login_hint:c.session.email,
    code_challenge_method:'S256',code_challenge:challenge,state});
  return {url:'https://accounts.google.com/o/oauth2/v2/auth?'+params};
}
export async function googleFinish(request:Request,env:Env,session:Session){
  const db=env.WEBXNI_DB!;
  const url=new URL(request.url);
  const state=url.searchParams.get('state')??'';
  if(!/^[A-Za-z0-9_-]{43}$/.test(state))fail(400,'Invalid OAuth state');
  const hash=await digest(state);
  const row=await db.prepare(`DELETE FROM oauth_requests WHERE state_hash=? AND user_id=? AND provider='google'
    AND expires_at>unixepoch() RETURNING website_id,sealed`).bind(hash,session.userId).first<{website_id:string;sealed:string}>();
  if(!row)fail(409,'This request expired or was already completed. Restart the connection.');
  const b=await db.prepare('SELECT business_id FROM websites WHERE id=?').bind(row.website_id).first<string>('business_id');
  if(!b)fail(404,'Website not found');
  const c=await context(request,env,session,b,row.website_id);
  requireAccess(c.owner);
  active(c.site);
  const {verifier,redirect}=await unseal<{verifier:string;redirect:string}>(env,c.id,'google:'+hash,row.sealed);
  const origin=originFor(env,request);
  if(redirect!==origin+googleCallback)fail(403,'Callback origin mismatch');
  const code=url.searchParams.get('code');
  const finish=(status:string)=>new Response(null,{status:303,headers:{location:origin+'/?setup=1&site='+c.id+'&google='+status,'referrer-policy':'no-referrer','cache-control':'no-store'}});
  if(!code||code.length>4096||url.searchParams.has('error'))return finish('cancelled');
  const grant=await token(env,{grant_type:'authorization_code',code,redirect_uri:redirect,code_verifier:verifier});
  if(!grant.refresh_token||!grant.scope)fail(409,'Consent with offline access to both read-only APIs is required.');
  // The chooser can ignore login_hint. Check the email returned by Google
  // before storing a credential or touching an existing connection. Never
  // echo details from a different Google account to a shared computer.
  const identity=await remote<{email?:string;email_verified?:boolean}>(env,'Google identity',
    'https://openidconnect.googleapis.com/v1/userinfo',{headers:bearer(grant.access_token)});
  if(identity?.email_verified!==true||typeof identity.email!=='string'||!identity.email.trim()||
    identity.email.trim().toLowerCase()!==session.email.trim().toLowerCase())return finish('account-mismatch');
  const client=await config(env);
  const actor=c.user;
  const aid=crypto.randomUUID(),identityHash=await digest(session.email.trim().toLowerCase());
  const old=await db.prepare("SELECT id FROM provider_accounts WHERE actor=? AND provider='google'").bind(actor).first<string>('id');
  // Reconnecting never silently reassigns another site's Google property.
  if(old)await disconnectGoogle(env,actor);
  await db.batch([
    await saveCredential(env,accountScope('google',actor),'oauth',actor,{refresh:grant.refresh_token,client:client.clientId,accountId:aid,identity:identityHash}),
    db.prepare("INSERT INTO provider_accounts(id,provider,actor,metadata) VALUES(?,'google',?,?)").bind(aid,actor,JSON.stringify({scopes,identityHash})),
    audit(db,b,actor,'google.consent','website',c.id,{scopes,identityChecked:true})]);
  return finish('connected');
}
export async function disconnectGoogle(env:Env,actor:string,revoke=false){
  const db=env.WEBXNI_DB!,scope=accountScope('google',actor);
  const stored=await credential<TokenRecord>(env,scope,'oauth');
  if(revoke&&stored){
    const res=await (env.PROVIDER_FETCH??fetch)('https://oauth2.googleapis.com/revoke',{method:'POST',body:new URLSearchParams({token:stored.refresh}),redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!res.ok&&res.status!==400)fail(502,'Google did not confirm revocation');
  }
  await db.batch([db.prepare(`UPDATE site_connections SET state='disconnected',last_sync=NULL,last_error=NULL,public_config='{}'
    WHERE provider IN ('gsc','ga4') AND json_extract(public_config,'$.accountId')=(SELECT id FROM provider_accounts WHERE actor=? AND provider='google')`).bind(actor),
    forget(env,scope,'oauth'),db.prepare("DELETE FROM provider_accounts WHERE actor=? AND provider='google'").bind(actor)]);
}
export async function googleToken(env:Env,accountId:string,site?:{id:string;business_id:string}) {
  const db=env.WEBXNI_DB!;
  const user=await db.prepare(`SELECT a.actor,u.email FROM provider_accounts a JOIN users u ON u.id=a.actor
    WHERE a.id=? AND a.provider='google' AND u.status='active'`).bind(accountId).first<{actor:string;email:string}>();
  if(!user)fail(409,'Reconnect Google in Settings');
  const {actor}=user;
  if(site&&!await db.prepare(`SELECT 1 FROM studio_memberships WHERE user_id=?
    AND ((role='webxni_admin' AND business_id IS NULL) OR (role='business_owner' AND business_id=? AND website_id IS NULL))`)
    .bind(actor,site.business_id).first())fail(403,'Google authorization no longer belongs to an owner');
  const saved=await credential<TokenRecord>(env,accountScope('google',actor),'oauth');
  const client=await config(env);
  if(!saved||saved.client!==client.clientId||saved.accountId!==accountId||
    saved.identity&&saved.identity!==await digest(user.email.trim().toLowerCase()))fail(409,'Reconnect Google');
  return (await token(env,{grant_type:'refresh_token',refresh_token:saved.refresh})).access_token;
}
export const propertyMatches=(property:string,domain:string)=>{
  if(property.startsWith('sc-domain:')) {
    const name=property.slice(10).toLowerCase();
    return publicDomain(domain)&&publicDomain(name)&&(hostKey(domain)===name||hostKey(domain).endsWith('.'+name));
  }
  try { const u=new URL(property); return inScope(u,domain)&&u.pathname==='/'&&!u.search&&!u.hash; }
  catch {return false;}
};
type Summary={accountSummaries?:{propertySummaries?:{property:string;displayName:string}[]}[];nextPageToken?:string};
type Streams={dataStreams?:{webStreamData?:{defaultUri?:string;measurementId?:string}}[]};
const googleAdmin='https://analyticsadmin.googleapis.com/v1beta/';
export async function googleAccount(env:Env,user:string){
  const accountId=await env.WEBXNI_DB!.prepare("SELECT id FROM provider_accounts WHERE actor=? AND provider='google'").bind(user).first<string>('id');
  if(!accountId)fail(409,'Connect your Google account first.');
  return accountId;
}

export async function searchProperties(env:Env,headers:Record<string,string>){
  const result=await remote<{siteEntry?:{siteUrl:string;permissionLevel:string}[]}>(env,'Search Console','https://www.googleapis.com/webmasters/v3/sites',{headers});
  const allowed=['siteOwner','siteFullUser','siteRestrictedUser'];
  return [...new Set((result.siteEntry??[]).filter(s=>allowed.includes(s.permissionLevel)&&typeof s.siteUrl==='string').map(s=>s.siteUrl))];
}

export async function analyticsProperties(env:Env,headers:Record<string,string>){
  const ga4=new Map<string,string>();
  let cursor='';
  for(let page=0;page<8;page++){
    const data:Summary=await remote(env,'Analytics Admin',googleAdmin+'accountSummaries?pageSize=200'+(cursor?'&pageToken='+encodeURIComponent(cursor):''),{headers});
    for(const account of data.accountSummaries??[]) for(const p of account.propertySummaries??[]) {
      if(/^properties\/\d{1,24}$/.test(p.property))ga4.set(p.property,String(p.displayName||p.property).slice(0,150));
    }
    cursor=data.nextPageToken??'';
    if(!cursor)break;
  }
  return {items:[...ga4].sort(([a],[b])=>a.localeCompare(b)).map(([id,name])=>({id,name})),truncated:!!cursor};
}

export async function webStreams(env:Env,headers:Record<string,string>,id:string){
  if(!/^properties\/\d{1,24}$/.test(id))fail(400,'Select a GA4 property');
  const data=await remote<Streams>(env,'Analytics Admin',googleAdmin+id+'/dataStreams?pageSize=200',{headers});
  return (data.dataStreams??[]).flatMap(s=>{
    const uri=s.webStreamData?.defaultUri;
    const tag=measurementId(s.webStreamData?.measurementId);
    return typeof uri==='string'&&/^https:\/\//i.test(uri)?[{uri,tag}]:[];
  });
}

// Tag Manager container IDs are not GA4 measurement IDs. The HTTPS hostname
// is mandatory. Public tags can help a human choose but cannot grant access.
function measurementId(raw:unknown){
  return typeof raw==='string'&&/^G-[A-Z0-9]{6,16}$/i.test(raw.trim())?raw.trim().toUpperCase():null;
}
export function webEvidence(streams:Awaited<ReturnType<typeof webStreams>>,domain:string,seen:unknown):WebEvidence|null{
  const same=streams.filter(s=>propertyMatches(s.uri,domain));
  if(!same.length)return null;
  const ids=[...new Set(same.flatMap(s=>s.tag?[s.tag]:[]))].sort();
  const observed=measurementId(seen);
  return {ids,observed,check:!observed||!ids.length?'unknown':ids.includes(observed)?'matches':'different'};
}
export async function checkStreams(env:Env,headers:Record<string,string>,property:string,site:{id:string;canonical_domain:string},pinned?:string){
  const streams=await webStreams(env,headers,property);
  const observed=await env.WEBXNI_DB!.prepare("SELECT json_extract(observed,'$.observedTag') tag FROM site_inventory WHERE website_id=?")
    .bind(site.id).first<string>('tag');
  const web=webEvidence(streams,site.canonical_domain,observed);
  if(!web)fail(409,'No HTTPS stream in this GA4 property matches the selected website.');
  const signature=await digest(JSON.stringify(web.ids));
  if(pinned&&pinned!==signature)fail(409,'The GA4 measurement IDs changed. Review the property and stream before reconnecting.');
  return {web,signature};
}

export async function properties(c:SiteContext) {
  requireAccess(c.owner);
  const {site,env}=c;
  const accountId=await googleAccount(env,c.user);
  const headers=bearer(await googleToken(env,accountId,site));
  const domain=site.canonical_domain;
  const gsc=(await searchProperties(env,headers)).filter(p=>propertyMatches(p,domain));
  const ga4=(await analyticsProperties(env,headers)).items;
  return {accountId,gsc,ga4};
}
