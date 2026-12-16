import {z} from 'zod';
import {audit,digest,fail,rate,readBody,requireAccess,respond} from './policy';
import {credential,forget,nonce,saveCredential} from './vault';
import {boundedText} from './public-site';
import {originFor} from './providers';
import {findSite,network,type SiteContext} from './sites';
import {enableNotifications,sendAllowed,recipients,recheck} from './notifications';
import type {Env} from './router';

const kind=z.enum(['form','call']);
const field=(n:number)=>z.string().trim().max(n).regex(/^[^\u0000-\u001f\u007f]*$/);
const details={
  eventId:z.string().regex(/^[A-Za-z0-9_:.~-]{8,128}$/),consent:z.literal(true),
  path:z.string().max(200).regex(/^\/(?!\/)[a-zA-Z0-9./_~%-]*$/).refine(v=>!v.includes('..')),
  name:field(120).optional(),phone:field(35).regex(/^[+\d() .-]{7,35}$/).optional(),email:z.email().max(254).optional(),
  service:field(160).optional(),message:z.string().trim().max(3500).optional(),campaign:field(120).optional(),
  occurredAt:z.iso.datetime().optional(),
};
const payload=z.discriminatedUnion('type',[
  z.object({...details,type:z.literal('form')}).strict(),
  z.object({...details,type:z.literal('call'),status:z.enum(['answered','missed','voicemail','abandoned']),
    durationSeconds:z.number().int().min(0).max(86400)}).strict(),
]).refine(x=>x.type==='call'||x.phone||x.email,'Provide a return phone or email.');
type Key={key:string;generation:string};
export const intakeRoute=/^\/api\/intake\/([a-z0-9-]{1,100})$/;
const encoder=new TextEncoder();
const authError='Check the intake key, event type, site, signature and timestamp.';
async function signed(body:string,secret:string,sig:string){
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const bytes=Uint8Array.from(sig.match(/../g)!,s=>parseInt(s,16));
  return crypto.subtle.verify('HMAC',key,bytes,encoder.encode(body));
}

// Called from a server-side Worker service binding or through the
// environment's Access service policy. Browser session cookies grant nothing.
export async function intake(request:Request,env:Env,id:string){
  const db=env.WEBXNI_DB;
  if(!db)fail(503,'Intake unavailable');
  if(request.method!=='POST')fail(405,'Use POST');
  if(request.headers.has('origin')||request.headers.has('sec-fetch-site'))fail(403,'Server requests only');
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))fail(415,'Send JSON');
  const time=request.headers.get('x-studio-timestamp')??'',sig=request.headers.get('x-studio-signature')??'';
  if(!/^\d{10}$/.test(time)||Math.abs(Date.now()/1000-Number(time))>300||!/^[0-9a-f]{64}$/.test(sig))fail(401,authError);
  let body:string;
  try{body=await boundedText(new Response(request.body,{headers:request.headers}),16_384);}catch{fail(413,'Request too large');}
  let value:unknown;
  try{value=JSON.parse(body);}catch{fail(400,'Send valid JSON');}
  const event=payload.parse(value);
  const source=await db.prepare('SELECT generation,label,domain FROM lead_sources WHERE website_id=? AND kind=?')
    .bind(id,event.type).first<{generation:string;label:string;domain:string}>();
  if(!source)fail(401,authError);
  const auth=await credential<Key>(env,id,'intake-'+event.type);
  if(!auth||auth.generation!==source.generation||!await signed(time+'.'+id+'.'+body,auth.key,sig))fail(401,authError);
  const site=await findSite(db,id);
  if(!site||site.canonical_domain!==source.domain)fail(401,authError);
  network(site);
  await rate(db,'intake:'+id+':'+event.type,60);
  const hash=await digest(body);
  const existing=async()=>{
    const old=await db.prepare('SELECT payload_hash FROM lead_receipts WHERE website_id=? AND kind=? AND event_id=?')
      .bind(id,event.type,event.eventId).first<string>('payload_hash');
    if(old&&old!==hash)fail(409,'Event ID already used for a different payload.');
    return !!old;
  };
  if(await existing())return respond({stored:true,duplicate:true});
  const lead=crypto.randomUUID(),actor='intake:'+event.type+':'+id;
  try{
    await db.batch([
      db.prepare(`INSERT INTO leads(id,business_id,website_id,source,name,phone,email,service,message,attribution_json,consent_json)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(lead,site.business_id,id,source.label,event.name||null,event.phone||null,event.email||null,
          event.service||null,event.message||null,JSON.stringify({path:event.path,campaign:event.campaign,source:event.type}),
          JSON.stringify({confirmed:true,timestamp:time})),
      db.prepare(`INSERT INTO lead_receipts(lead_id,website_id,kind,event_id,generation,payload_hash,path,campaign,call_status,duration_seconds,occurred_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(lead,id,event.type,event.eventId,source.generation,hash,event.path,event.campaign??null,
          event.type==='call'?event.status:null,event.type==='call'?event.durationSeconds:null,event.occurredAt??null),
      audit(db,site.business_id,actor,'lead.received','lead',lead,{websiteId:id,kind:event.type},'system')]);
  }catch{
    if(await existing())return respond({stored:true,duplicate:true});
    fail(503,'Lead not confirmed. Retry the same event ID.');
  }
  return respond({stored:true,duplicate:false},201);
}

const confirmDomain=field(253);
const operations=z.discriminatedUnion('action',[
  z.object({action:z.literal('enable'),kind,label:field(70).min(2),confirmDomain}).strict(),
  z.object({action:z.literal('disable'),kind,confirmDomain}).strict(),
  z.object({action:z.literal('notify'),recipient:field(100),key:z.string().trim().regex(/^re_[a-zA-Z0-9_-]{12,256}$/),
    sender:z.email().max(254),confirmDomain,authorize:z.literal(true)}).strict(),
  z.object({action:z.literal('silence'),confirmDomain}).strict(),
  z.object({action:z.literal('check'),id:z.string().regex(/^[a-f0-9]{32}$/),confirmDomain}).strict(),
]);
async function intakeSummary(c:SiteContext){
  const db=c.db;
  const sources=await db.prepare(`SELECT s.kind,s.label,s.updated_at AS updated,
    (SELECT max(r.received_at) FROM lead_receipts r WHERE r.kind=s.kind AND r.website_id=s.website_id AND r.generation=s.generation) latest
    FROM lead_sources s WHERE s.website_id=? ORDER BY kind`).bind(c.id).all();
  const delivery=await db.prepare(`SELECT recipient,sender,updated_at AS updated FROM lead_delivery_settings WHERE website_id=?`).bind(c.id).first();
  const history=await db.prepare(`SELECT d.id,d.status,d.attempts,d.checks,d.last_error AS error,d.updated_at AS updated,
     r.kind,r.path,r.received_at AS received FROM lead_deliveries d JOIN lead_receipts r ON d.lead_id=r.lead_id AND r.website_id=d.website_id
     WHERE d.website_id=? ORDER BY d.rowid DESC LIMIT 30`).bind(c.id).all();
  return {endpoint:originFor(c.env,c.request)+'/api/intake/'+c.id,ready:!!c.env.VAULT_KEY&&!!c.site.authorized,canSend:sendAllowed(c.env),
    sources:sources.results,recipients:await recipients(db,c.b,c.id),delivery,history:history.results};
}
export async function intakeSettings(c:SiteContext){
  requireAccess(c.owner);
  if(c.request.method==='GET')return respond(await intakeSummary(c));
  const op=operations.parse(await readBody(c.request,4000));
  const {db,env,id,user}=c;
  if(op.confirmDomain!==c.site.canonical_domain)fail(409,'Type the registered domain to confirm.');
  const log=audit(db,c.b,user,'intake.'+op.action,'website',id,'kind'in op?{kind:op.kind}:{});
  switch(op.action){
    case 'enable':{
      network(c.site);
      const key=nonce(),generation=crypto.randomUUID();
      await db.batch([
        await saveCredential(env,id,'intake-'+op.kind,user,{key,generation}),
        db.prepare(`INSERT INTO lead_sources(website_id,kind,generation,domain,label,updated_by)
          VALUES(?,?,?,?,?,?) ON CONFLICT(website_id,kind) DO UPDATE SET generation=excluded.generation,
          updated_at=CURRENT_TIMESTAMP,updated_by=excluded.updated_by,domain=excluded.domain,label=excluded.label`)
          .bind(id,op.kind,generation,op.confirmDomain,op.label,user),log]);
      return respond({...await intakeSummary(c),key},201);
    }
    case 'disable':await db.batch([forget(env,id,'intake-'+op.kind),
      db.prepare('DELETE FROM lead_sources WHERE website_id=? AND kind=?').bind(id,op.kind),log]);break;
    case 'silence':await db.batch([forget(env,id,'lead-resend'),db.prepare('DELETE FROM lead_delivery_settings WHERE website_id=?').bind(id),log]);break;
    case 'notify':network(c.site);await enableNotifications(c,op);break;
    case 'check':await rate(db,'delivery:'+c.id,5);await recheck(c,op.id);break;
  }
  return respond(await intakeSummary(c));
}
