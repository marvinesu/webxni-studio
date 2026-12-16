import {z} from 'zod';
import {audit,canPublish,digest,fail,readBody,rate,requireAccess,respond} from './policy';
import {credential,forget,nonce,saveCredential} from './vault';
import {boundedText,publicDomain} from './public-site';
import {connection,remote} from './providers';
import type {SiteContext} from './sites';
import {hasTags,unavailable,type RuntimeChange,type RuntimeKind,type RuntimePolicy,type RuntimeSummary} from '../shared/runtime';

const hex=z.string().regex(/^[0-9a-f]{64}$/);
const version=z.union([z.literal('initial'),hex]);
const kind=z.enum(['wordpress','worker']);
const tags=z.object({analytics:z.string().regex(/^(?:G-[A-Z0-9]{4,20})?$/),ads:z.string().regex(/^(?:AW-[0-9]{5,18})?$/),
  clarity:z.string().regex(/^(?:[a-z0-9]{5,24})?$/),meta:z.string().regex(/^(?:[0-9]{5,24})?$/)}).strict();
const policy=z.object({paused:z.boolean(),pauseOn:z.iso.date().nullable(),tags}).strict();
const op=z.discriminatedUnion('action',[
  z.object({action:z.literal('pair'),host:z.string().max(253),kind,code:z.string().regex(/^wx1\.[a-z0-9-]{1,128}\.[\w-]{43}$/)}).strict(),
  z.object({action:z.literal('inspect')}).strict(),
  z.object({action:z.literal('tracking'),version,tags}).strict(),
  z.object({action:z.literal('availability'),version,paused:z.boolean(),pauseOn:z.iso.date().nullable()}).strict(),
  z.object({action:z.literal('approve'),confirmDomain:z.string(),fingerprint:hex,id:z.uuid(),applyNow:z.literal(true)}).strict(),
  z.object({action:z.literal('discard'),id:z.uuid()}).strict(),
  z.object({action:z.literal('detach'),confirmDomain:z.string(),keepWebsiteSettings:z.literal(true)}).strict(),
]);
type Remote={host:string;kind:RuntimeKind};
type Link=Remote&{version:string;policy:string;generation:string;checked_at:string;public_status:number|null;visible:number;error:string|null};
type Change={id:string;purpose:RuntimeChange['purpose'];host:string;generation:string;fingerprint:string;created_by:string;
  before_policy:string;after_policy:string;created_at:string;expires_at:number;authorized_by:string|null;
  confirmed_at:string|null;state:RuntimeChange['state'];base_version:string};
const envelope=z.object({payload:z.string().max(3000).regex(/^[a-zA-Z0-9+/]+=*$/),mac:hex}).strict();
const receipt=z.object({v:z.literal(1),site:z.string(),host:z.string(),kind,nonce:z.string(),version,policy}).strict();
type Receipt=z.infer<typeof receipt>;
const utf=new TextEncoder();
async function signed(code:string,message:string,signature?:string){
  const key=await crypto.subtle.importKey('raw',utf.encode(code),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
  if(signature){
    const s=Uint8Array.from(signature.match(/../g)!,part=>Number.parseInt(part,16));
    if(!await crypto.subtle.verify('HMAC',key,s,utf.encode(message)))fail(502,'The website signature failed verification.');
    return '';
  }
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,utf.encode(message))),v=>v.toString(16).padStart(2,'0')).join('');
}
function validate(c:SiteContext,r:Remote){
  const domain=c.site.canonical_domain;
  requireAccess(c.site.authorized&&publicDomain(domain)&&[domain,'www.'+domain].includes(r.host),'Verify this website and its exact hostname first.');
}
async function send(c:SiteContext,r:Remote,code:string,apply?:{base:string;version:string;policy:RuntimePolicy}){
  validate(c,r);
  if(code.split('.')[1]!==c.id)fail(409,'A different site owns this key.');
  if(apply)requireAccess(canPublish(c.env),'Use production to apply settings.');
  const path=r.kind==='worker'?'/.well-known/webxni-runtime':'/wp-json/webxni/v1/policy';
  const challenge=nonce(18);
  const raw=JSON.stringify({v:1,site:c.id,host:r.host,nonce:challenge,time:Math.floor(Date.now()/1000),op:apply?'apply':'inspect',...apply});
  const data=await remote(c.env,'Website connector','https://'+r.host+path,{method:'POST',body:raw,headers:{
    'content-type':'application/json','x-webxni-signature':await signed(code,'wx-policy-in\n'+raw)
  }},5000);
  const parsed=envelope.safeParse(data);
  if(!parsed.success)fail(502,'No signed response. Check the connector and its cache settings.');
  const {payload,mac}=parsed.data;
  await signed(code,'wx-policy-out\n'+payload,mac);
  let answer;
  try{answer=receipt.parse(JSON.parse(atob(payload)));}catch{fail(502,'The connector returned an unsupported policy.');}
  if(answer.site!==c.id||answer.host!==r.host||answer.nonce!==challenge||answer.kind!==r.kind)fail(502,'The signed response did not match this site and request.');
  if(apply&&(answer.version!==apply.version||JSON.stringify(answer.policy)!==JSON.stringify(apply.policy)))
    fail(502,'The website could not confirm the exact settings.');
  return answer;
}
async function probe(c:SiteContext,r:Receipt){
  const missing={status:null,visible:false,html:'',error:'The public homepage could not be checked. Check the canonical hostname and page cache.'};
  try {
    const response=await (c.env.SITE_FETCH??fetch)('https://'+r.host+'/',{
      method:'GET',redirect:'manual',signal:AbortSignal.timeout(8000),headers:{accept:'text/html','cache-control':'no-cache'}});
    const status=response.status;
    const html=await boundedText(response,1_600_000);
    const paused=unavailable(r.policy);
    const marker=response.headers.get('x-webxni-policy');
    const attrs=html.match(/\bdata-wx-tags=['"]([a-zA-Z0-9+/]+=*)['"]/);
    const same=attrs?JSON.stringify(tags.parse(JSON.parse(atob(attrs[1]))))===JSON.stringify(r.policy.tags):false;
    const visible=marker===r.version&&(paused?status===503&&Number(response.headers.get('retry-after'))>0:
      status===200&&(hasTags(r.policy.tags)?same:!attrs));
    return {status,visible,html,error:visible?null:'Connector responded. The public homepage does not yet match. Check caching, redirects and the installed theme.'};
  }catch{return missing;}
}
async function summary(c:SiteContext){
  const r=await getLink(c);
  const rows=await c.db.prepare('SELECT * FROM runtime_proposals WHERE website_id=? ORDER BY rowid DESC LIMIT 30').bind(c.id).all<Change>();
  const now=Math.floor(Date.now()/1000);
  return respond({allowed:canPublish(c.env),paired:r?{kind:r.kind,host:r.host,version:r.version,policy:JSON.parse(r.policy),checked:r.checked_at,
    publicStatus:r.public_status,visible:!!r.visible,error:r.error}:null,
    changes:rows.results.map(v=>({id:v.id,purpose:v.purpose,host:v.host,fingerprint:v.fingerprint,created:v.created_at,
      createdBy:v.created_by,approvedBy:v.authorized_by,before:JSON.parse(v.before_policy),after:JSON.parse(v.after_policy),
      state:v.state==='ready'&&v.expires_at<=now?'stale':v.state,confirmed:v.confirmed_at,expires:v.expires_at}))} satisfies RuntimeSummary);
}
const getLink=(c:SiteContext)=>c.db.prepare('SELECT * FROM runtime_links WHERE website_id=?').bind(c.id).first<Link>();
const event=(c:SiteContext,action:string,details:Record<string,unknown>)=>audit(c.db,c.b,c.user,'runtime.'+action,'website',c.id,details);
async function pair(c:SiteContext,r:Remote&{code:string}){
  if(await getLink(c))fail(409,'Disconnect the previous link first.');
  const signed=await send(c,r,r.code),check=await probe(c,signed);
  await c.db.batch([
    c.db.prepare(`INSERT INTO runtime_links(website_id,generation,host,kind,version,policy,public_status,visible,error)
      VALUES(?,?,?,?,?,?,?,?,?)`).bind(c.id,crypto.randomUUID(),r.host,r.kind,signed.version,JSON.stringify(signed.policy),
        check.status,+check.visible,check.error),
    await saveCredential(c.env,c.id,'runtime',c.user,r.code),
    event(c,'pair',{host:r.host,kind:r.kind,version:signed.version,visible:check.visible})]);
}
async function inspect(c:SiteContext,r:Link,code:string){
  const current=await send(c,r,code),check=await probe(c,current);
  const snapshot=JSON.stringify(current.policy);
  await c.db.batch([c.db.prepare(`UPDATE runtime_links SET policy=?,version=?,checked_at=CURRENT_TIMESTAMP,public_status=?,visible=?,error=?
      WHERE website_id=? AND generation=?`).bind(snapshot,current.version,check.status,+check.visible,check.error,c.id,r.generation),
    c.db.prepare(`UPDATE runtime_proposals SET state='confirmed',confirmed_at=CURRENT_TIMESTAMP
      WHERE website_id=? AND generation=? AND state IN ('applying','uncertain') AND fingerprint=? AND after_policy=? AND authorized_by IS NOT NULL`)
      .bind(c.id,r.generation,current.version,snapshot),
    c.db.prepare(`UPDATE runtime_proposals SET state='stale' WHERE website_id=? AND generation=? AND state='ready' AND
      (base_version!=? OR before_policy!=? OR expires_at<=unixepoch())`).bind(c.id,r.generation,current.version,snapshot),
    event(c,'check',{version:current.version,visible:check.visible,status:check.status})]);
  return {current,check};
}

type Action=z.infer<typeof op>;
async function eligible(c:SiteContext,purpose:Change['purpose'],before:RuntimePolicy,after:RuntimePolicy,check:Awaited<ReturnType<typeof probe>>){
  if(JSON.stringify(before)===JSON.stringify(after))fail(409,'No settings have changed.');
  if(purpose==='availability'){
    if(JSON.stringify(before.tags)!==JSON.stringify(after.tags))fail(409,'Review tracking separately.');
    if(after.pauseOn&&after.pauseOn!==before.pauseOn){
      const next=await c.db.prepare('SELECT renew_on FROM site_operations WHERE website_id=?').bind(c.id).first<string>('renew_on');
      if(!next||after.pauseOn!==next||next<=new Date().toISOString().slice(0,10))
        fail(409,'Choose the current, future renewal date or use immediate maintenance.');
    }
    return;
  }
  if(after.paused!==before.paused||after.pauseOn!==before.pauseOn)fail(409,'Review maintenance separately.');
  const added=(k:keyof RuntimePolicy['tags'])=>after.tags[k]&&after.tags[k]!==before.tags[k];
  if(!Object.keys(after.tags).some(k=>added(k as keyof RuntimePolicy['tags'])))return;
  if(!c.site.enabled||!check.visible||check.status!==200)fail(409,'Check a working, active homepage before introducing tags.');
  const {html}=check;
  if((added('analytics')||added('ads'))&&/googletagmanager\.com|google-analytics\.com|\bgtag\s*\(/i.test(html))
    fail(409,'An existing Google tag or tag manager needs review in the website first.');
  if(added('meta')&&/connect\.facebook\.net|\bfbq\s*\(/i.test(html))fail(409,'An existing Meta Pixel needs review in the website first.');
  if(added('clarity')){
    if(/clarity\.ms\/tag|\bclarity\s*\(\s*['"]/i.test(html))fail(409,'An existing Clarity tag needs review in the website first.');
    const project=await connection<{property:string}>(c.db,c.id,'clarity');
    if(project&&project.config.property!==after.tags.clarity)fail(409,'Use the connected Clarity project for this site.');
  }
}
const fingerprint=(c:SiteContext,r:Link,id:string,purpose:string,after:string)=>digest(JSON.stringify([
  'webxni-live-v1',c.env.APP_ENV,c.b,c.id,r.kind,r.host,r.generation,id,purpose,r.version,r.policy,after]));
async function propose(c:SiteContext,r:Link,action:Extract<Action,{action:'availability'|'tracking'}>,code:string){
  const {current,check}=await inspect(c,r,code);
  if(r.version!==action.version||current.version!==r.version||JSON.stringify(current.policy)!==r.policy)
    fail(409,'Live settings changed. Review the current settings first.');
  const next=policy.parse(action.action==='availability'?{...current.policy,paused:action.paused,pauseOn:action.pauseOn}:
    {...current.policy,tags:action.tags});
  await eligible(c,action.action,current.policy,next,check);
  const id=crypto.randomUUID(),json=JSON.stringify(next);
  const hash=await fingerprint(c,r,id,action.action,json);
  await c.db.batch([
    c.db.prepare("UPDATE runtime_proposals SET state='discarded' WHERE website_id=? AND state='ready' AND purpose=?")
      .bind(c.id,action.action),
    c.db.prepare(`INSERT INTO runtime_proposals(id,website_id,generation,purpose,base_version,before_policy,after_policy,fingerprint,
      host,created_by,expires_at,state) VALUES(?,?,?,?,?,?,?,?,?,?,unixepoch()+3600,'ready')`)
      .bind(id,c.id,r.generation,action.action,r.version,r.policy,json,hash,r.host,c.user),
    event(c,'propose',{id,purpose:action.action,hash,host:r.host})]);
}
async function approve(c:SiteContext,r:Link,action:Extract<Action,{action:'approve'}>,code:string){
  requireAccess(canPublish(c.env),'Only production can apply changes.');
  if(action.confirmDomain!==c.site.canonical_domain)fail(409,'Confirm this exact website domain.');
  const p=await c.db.prepare(`SELECT * FROM runtime_proposals WHERE id=? AND website_id=? AND state='ready' AND expires_at>unixepoch()`)
    .bind(action.id,c.id).first<Change>();
  if(!p||p.host!==r.host||p.base_version!==r.version||p.before_policy!==r.policy||p.generation!==r.generation||p.fingerprint!==action.fingerprint||
     p.fingerprint!==await fingerprint(c,r,p.id,p.purpose,p.after_policy))fail(409,'Review the exact current proposal.');
  const {current,check}=await inspect(c,r,code);
  if(current.version!==r.version||JSON.stringify(current.policy)!==r.policy)fail(409,'The website has changed since this proposal.');
  const after=policy.parse(JSON.parse(p.after_policy));
  await eligible(c,p.purpose,current.policy,after,check);
  const claim=await c.db.prepare(`UPDATE runtime_proposals SET state='applying',authorized_at=CURRENT_TIMESTAMP,authorized_by=?
    WHERE id=? AND website_id=? AND state='ready' AND expires_at>unixepoch() AND fingerprint=? RETURNING id`)
    .bind(c.user,p.id,c.id,p.fingerprint).first();
  if(!claim)fail(409,'This review has expired.');
  try {
    await event(c,'authorize',{id:p.id,host:r.host,purpose:p.purpose,hash:p.fingerprint,prior:r.version}).run();
    await send(c,r,code,{base:r.version,version:p.fingerprint,policy:after});
    const verified=await inspect(c,r,code);
    if(verified.current.version!==p.fingerprint||JSON.stringify(verified.current.policy)!==p.after_policy)
      fail(502,'The final policy differs from the approved change.');
    await event(c,'verified',{id:p.id,hash:p.fingerprint,public:verified.check.visible}).run();
  }catch{
    await c.db.batch([
      c.db.prepare("UPDATE runtime_proposals SET state='uncertain' WHERE id=? AND website_id=? AND state='applying'").bind(p.id,c.id),
      c.db.prepare("UPDATE runtime_links SET error='Check the website to resolve this change.',visible=0 WHERE website_id=?").bind(c.id),
      event(c,'unverified',{id:p.id,hash:p.fingerprint})]);
    fail(502,'The change could not be confirmed. Check the website before proposing another change.');
  }
}
async function handle(c:SiteContext,r:Link,action:Exclude<Action,{action:'pair'}>){
  if(action.action==='detach'){
    if(action.confirmDomain!==c.site.canonical_domain)fail(409,'Type the exact domain to disconnect.');
    await c.db.batch([forget(c.env,c.id,'runtime'),
      c.db.prepare('DELETE FROM runtime_links WHERE website_id=? AND generation=?').bind(c.id,r.generation),
      c.db.prepare("UPDATE runtime_proposals SET state='discarded' WHERE website_id=? AND state='ready'").bind(c.id),
      event(c,'disconnect',{host:r.host,existingPolicy:r.version})]);
    return;
  }
  if(action.action==='discard'){
    const result=await c.db.prepare("UPDATE runtime_proposals SET state='discarded' WHERE website_id=? AND id=? AND state='ready' RETURNING id")
      .bind(c.id,action.id).first();
    if(!result)fail(409,'No pending review for this change.');
    await event(c,'discard',{id:action.id}).run();
    return;
  }
  const code=await credential<string>(c.env,c.id,'runtime');
  if(!code)fail(409,'Connect this site first.');
  if(action.action==='inspect'){
    try{await inspect(c,r,code);}
    catch(e){
      await c.db.prepare("UPDATE runtime_links SET visible=0,error='Check the installed key, host and connector.' WHERE website_id=?").bind(c.id).run();
      throw e;
    }
  }else if(action.action==='approve')await approve(c,r,action,code);
  else await propose(c,r,action,code);
}
export async function runtime(c:SiteContext){
  requireAccess(c.owner&&c.site.state!=='deleted','Only the website owner can manage the live connector.');
  if(c.request.method==='GET')return summary(c);
  const action=op.parse(await readBody(c.request,5000));
  await rate(c.db,'runtime:'+c.id,30,600);
  if(action.action==='pair'){
    await pair(c,action);
  }else{
    const lease=await c.db.prepare(`UPDATE runtime_links SET applying_until=unixepoch()+110
      WHERE website_id=? AND applying_until<=unixepoch() RETURNING *`).bind(c.id).first<Link>();
    if(!lease)fail(409,'Connect the website or wait for the current check to finish.');
    try{await handle(c,lease,action);}
    finally{
      await c.db.prepare('UPDATE runtime_links SET applying_until=0 WHERE website_id=? AND generation=?').bind(c.id,lease.generation).run();
    }
  }
  return summary(c);
}
