import {z} from 'zod';
import type {Env} from './router';
import type {SiteContext} from './sites';
import {audit,fail,requireAccess} from './policy';
import {credential,saveCredential} from './vault';
import {bearer,remote} from './providers';

// Recipient scope is re-checked before each send. Only a link to the inbox
// leaves Studio. The lead's name, contacts, path and message stay in D1.
const api='https://api.resend.com';
export const sendAllowed=(env:Env)=>env.APP_ENV==='production'||(env.APP_ENV==='test'&&!!env.PROVIDER_FETCH);
export async function recipients(db:D1Database,b:string,id:string){
  return (await db.prepare(`SELECT DISTINCT u.id,u.display_name name,u.email FROM users u JOIN studio_memberships m ON u.id=m.user_id
    WHERE u.status='active' AND (m.role='webxni_admin' OR (m.business_id=? AND m.role IN ('business_owner','editor')
    AND (m.website_id IS NULL OR m.website_id=?))) AND NOT EXISTS (SELECT 1 FROM service_identities s WHERE s.user_id=u.id)
    ORDER BY name`).bind(b,id).all<{id:string;name:string;email:string}>()).results;
}
export async function enableNotifications(c:SiteContext,op:{recipient:string;key:string;sender:string}){
  requireAccess(c.owner&&sendAllowed(c.env),'Connect email delivery in the production workspace.');
  const sender=op.sender.toLowerCase(),domain=sender.split('@')[1];
  const host=c.site.canonical_domain.replace(/^www\./,'');
  if(domain!==host&&!domain.endsWith('.'+host)&&!(c.admin&&(domain==='webxni.com'||domain.endsWith('.webxni.com'))))
    fail(400,'Use a sender domain belonging to this website.');
  const user=(await recipients(c.db,c.b,c.id)).find(x=>x.id===op.recipient);
  if(!user||!z.email().safeParse(user.email).success)fail(409,'Select an active website team member.');
  const account=await remote<{data:{name:string;status:string}[]}>(c.env,'Resend',api+'/domains?limit=100',{headers:bearer(op.key)});
  if(!account.data?.some(x=>x.name.toLowerCase()===domain&&x.status==='verified'))
    fail(409,'Resend has not verified this sender domain.');
  const generation=crypto.randomUUID();
  await c.db.batch([
    c.db.prepare('DELETE FROM lead_delivery_settings WHERE website_id=?').bind(c.id),
    await saveCredential(c.env,c.id,'lead-resend',c.user,{generation,key:op.key,to:user.email}),
    c.db.prepare(`INSERT INTO lead_delivery_settings(website_id,generation,domain,recipient,sender,updated_by)
      VALUES(?,?,?,?,?,?)`).bind(c.id,generation,c.site.canonical_domain,user.id,sender,c.user),
    audit(c.db,c.b,c.user,'intake.notify','website',c.id,{provider:'resend',recipient:user.id,sender})]);
}
type Delivery={id:string;lead_id:string;website_id:string;generation:string;attempts:number;checks:number;provider_id:string|null;status:string;created_at:string};
type State='accepted'|'delayed'|'delivered'|'bounced'|'failed'|'unconfirmed'|'canceled'|'queued';
const due="status IN ('queued','sending','accepted','delayed') AND next_at<=unixepoch()";
async function processDelivery(env:Env,id:string,site?:string){
  const db=env.WEBXNI_DB!;
  // A timed lease permits recovery from a terminated Worker. Reuse of a
  // provider idempotency key is bounded to the first 23 hours.
  const row=await db.prepare(`UPDATE lead_deliveries SET next_at=unixepoch()+120,
      status=CASE WHEN provider_id IS NULL THEN 'sending' ELSE 'accepted' END,
      attempts=attempts+(provider_id IS NULL),checks=checks+(provider_id IS NOT NULL),updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND ${site?"website_id=? AND provider_id IS NOT NULL AND status IN ('accepted','delayed','unconfirmed')":
        due} RETURNING *`).bind(id,...(site?[site]:[])).first<Delivery>();
  if(!row)return false;
  const setup=await db.prepare(`SELECT d.sender,d.recipient,d.domain,w.business_id FROM lead_delivery_settings d
    JOIN operational_sites w ON d.website_id=w.id AND w.canonical_domain=d.domain
    JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
    JOIN leads l ON l.website_id=w.id AND l.business_id=w.business_id
    WHERE d.website_id=? AND d.generation=? AND l.id=? AND l.status NOT IN ('spam','archived')`)
    .bind(row.website_id,row.generation,row.lead_id).first<{sender:string;recipient:string;domain:string;business_id:string}>();
  async function change(status:State,delay=0,error:string|null=null,provider=row!.provider_id){
    const update=db.prepare(`UPDATE lead_deliveries SET status=?,provider_id=?,next_at=unixepoch()+?,last_error=?,updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND website_id=? AND generation=? AND status IN ('sending','accepted') AND attempts=? AND checks=?`)
      .bind(status,provider,delay,error,row!.id,row!.website_id,row!.generation,row!.attempts,row!.checks);
    if(!setup)await update.run();
    else await db.batch([update,audit(db,setup.business_id,'lead-delivery','lead.notification.'+status,'lead',row!.lead_id,
      {websiteId:row!.website_id,attempts:row!.attempts,checks:row!.checks},'system')]);
    return true;
  }
  if(!setup)return change('canceled',0,'Website, lead or recipient unavailable.');
  const key=await credential<{generation:string;key:string;to:string}>(env,row.website_id,'lead-resend');
  if(!key||key.generation!==row.generation||!(await recipients(db,setup.business_id,row.website_id)).some(x=>x.id===setup.recipient&&x.email===key.to))
    return change('canceled',0,'Delivery setting or team access changed.');
  const age=(Date.now()-Date.parse(row.created_at.replace(' ','T')+'Z'))/1000;
  if(row.provider_id){
    try{
      const status=await remote<{id:string;last_event:string}>(env,'Resend',api+'/emails/'+row.provider_id,{headers:bearer(key.key)},200_000);
      if(status.id!==row.provider_id)throw Error('Message mismatch');
      const value=status.last_event;
      if(['delivered','opened','clicked'].includes(value))return change('delivered');
      if(['bounced','suppressed','complained'].includes(value))return change('bounced',0,'The recipient did not accept this email.');
      if(['failed','canceled'].includes(value))return change('failed',0,'Email delivery failed at the provider.');
      if(row.checks>=8)return change('unconfirmed',0,'Delivery has not been confirmed.');
      return change(value==='delivery_delayed'?'delayed':'accepted',Math.min(7200,300*2**row.checks));
    }catch{
      return change(row.checks>=8?'unconfirmed':'accepted',1800,'Unable to verify delivery with Resend.');
    }
  }
  if(row.attempts>4||age>23*3600)return change('unconfirmed',0,'Check the provider before resending.');
  try{
    const sent=await remote<{id:string}>(env,'Resend',api+'/emails',{method:'POST',
      headers:{...bearer(key.key),'Idempotency-Key':'studio-lead-'+row.id},body:JSON.stringify({
        from:setup.sender,to:[key.to],subject:'New inquiry on '+setup.domain,
        text:'A new inquiry is available in your secure Studio inbox.\n\nhttps://studio.webxni.com/?site='+row.website_id+'&tab=leads',
      })});
    const provider=z.uuid().parse(sent.id);
    return change('accepted',300,null,provider);
  }catch{
    return change(row.attempts>=4?'unconfirmed':'queued',300*2**(row.attempts-1),'Resend did not confirm the request. The lead is saved.');
  }
}
export async function runNotifications(env:Env){
  if(!sendAllowed(env)||!env.WEBXNI_DB)return;
  const items=await env.WEBXNI_DB.prepare(`SELECT id FROM lead_deliveries WHERE ${due} ORDER BY next_at LIMIT 8`).all<{id:string}>();
  for(const {id} of items.results)await processDelivery(env,id);
}
export async function recheck(c:SiteContext,id:string){
  requireAccess(c.owner&&sendAllowed(c.env));
  if(!await processDelivery(c.env,id,c.id))fail(409,'This delivery cannot be refreshed.');
}
