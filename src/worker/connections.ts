import {z} from 'zod';
import {accountHints} from './shared-models';
import {requireAccess,audit,readBody,rate,fail,respond} from './policy';
import {network,active,type SiteContext} from './sites';
import {appScope,remote,modelHeaders,modelOrigin,connect,originFor,type ConnectionRow} from './providers';
import {credential,forget,saveCredential} from './vault';
import {googleStart,googleCallback,properties,configSchema,disconnectGoogle} from './google';
import {appManifest,registerGithub,type AppKey} from './github-app';
import {hostList,syncHostinger,unplugHostinger,hostingerAvailability} from './hostinger';
import {linkCloudflare} from './cloudflare';
import {connectWordPress} from './wordpress';
import {clarity, insertMeasurements, rangeFor, synchronize} from './measurements';
const secret=z.string().trim().min(12).max(6000).regex(/^[\x21-\x7E]+$/);
const keyBody=z.object({action:z.literal('model'),provider:z.enum(['openai','anthropic']),key:secret,
  model:z.string().trim().regex(/^[A-Za-z0-9_.:-]{2,120}$/),dailyRuns:z.number().int().min(1).max(25)});
const input=z.discriminatedUnion('action',[
  z.object({action:z.literal('cloudflare'),key:secret,confirmDomain:z.string().max(253)}).strict(),
  keyBody,configSchema.extend({action:z.literal('google-client')}),
  z.object({action:z.literal('oauth')}),z.object({action:z.literal('properties')}),
  z.object({action:z.literal('property'),provider:z.enum(['ga4','gsc']),property:z.string().max(350)}),
  z.object({action:z.literal('revoke-google'),confirm:z.literal(true)}),
  z.object({action:z.literal('github-manifest')}),
  z.object({action:z.literal('github'),id:z.string().regex(/^\d+$/),pem:z.string().trim().min(120).max(14000)}),
  z.object({action:z.literal('hostinger'),key:secret.optional(),readDomains:z.boolean().default(false),readAgency:z.boolean().default(false)}),
  z.object({action:z.literal('maintenance'),confirm:z.string(),enabled:z.boolean().optional()}),
  z.object({action:z.literal('wordpress'),host:z.string().max(253),username:z.string().trim().min(1).max(120),password:z.string().trim().max(75)}),
  z.object({action:z.literal('clarity'),key:secret,project:z.string().trim().regex(/^[a-z0-9]{4,40}$/i)}),
  z.object({action:z.literal('disconnect'),provider:z.enum(['ga4','gsc','wordpress','clarity','cloudflare','openai','anthropic','hostinger','github']),confirm:z.literal(true)}),
]);
async function saveModel(c:SiteContext,body:z.infer<typeof keyBody>){
  const {provider,key,model,dailyRuns}=body;
  const result=await remote<{id:string}>(c.env,provider,modelOrigin(provider)+'/models/'+model,{headers:modelHeaders(provider,key)});
  if(!result.id)fail(409,'The model was not verified');
  await c.db.batch([await saveCredential(c.env,c.id,provider,c.user,key),connect(c.db,c.id,provider,'connected',{model,dailyRuns}),
    audit(c.db,c.b,c.user,'model.connect','website',c.id,{provider,model,dailyRuns})]);
}
async function summary(c:SiteContext){
  const {db,id,user,env,admin}=c;
  const records=await db.prepare(`SELECT provider,state,public_config,last_error,last_sync FROM site_connections
    WHERE website_id=? AND state!='disconnected'`).bind(id).all<ConnectionRow>();
  const connections=records.results.map(row=>{
    const {accountId,account,generation,...config}=JSON.parse(row.public_config);
    return {provider:row.provider,state:row.state,config,lastError:row.last_error,lastSync:row.last_sync};
  });
  if(!c.owner)return respond({connections});
  const usage=await db.prepare(`SELECT provider,count(*) calls,max(created_at) lastCall,
      sum(request_day=date('now')) today,coalesce(sum(input_tokens),0) input,coalesce(sum(output_tokens),0) output
    FROM model_usage WHERE website_id=? GROUP BY provider`).bind(id).all<{provider:string}>();
  const keys=await db.prepare('SELECT provider FROM site_credentials WHERE scope=?').bind(appScope).all<{provider:string}>();
  const configured=keys.results.map(x=>x.provider);
  const account=await db.prepare("SELECT id,updated_at FROM provider_accounts WHERE actor=? AND provider='google'").bind(user).first<{id:string;updated_at:string}>();
  const github=admin&&configured.includes('github')?await credential<AppKey>(env,appScope,'github'):null;
  const hosts=admin&&configured.includes('hostinger')?await hostList(c):[];
  return respond({connections,usage:usage.results,environment:env.APP_ENV,secure:!!env.VAULT_KEY,googleConfigured:configured.includes('google'),
    googleConsent:!!account,callback:originFor(env,c.request)+googleCallback,platform:admin?{hosts,hints:await accountHints(db,c.session),
      github:github?.slug?'https://github.com/apps/'+github.slug+'/installations/new':null,hostinger:configured.includes('hostinger')}:null});
}
export async function connections(c:SiteContext) {
  const {request,env,db,b,id,user}=c;
  if(request.method==='GET')return summary(c);
  requireAccess(c.owner,'Only the owner can connect services');
  const action=input.parse(await readBody(request,24_000));
  await rate(db,'connect:'+user,30,600);
  if(action.action==='maintenance')return respond(await hostingerAvailability(c,action.confirm,action.enabled));
  if(action.action!=='disconnect' && action.action!=='revoke-google') active(c.site);
  switch(action.action){
    case 'hostinger': await syncHostinger(c,action.key,action.readDomains,action.readAgency); break;
    case 'google-client':{
      requireAccess(c.admin);
      const client={clientId:action.clientId,clientSecret:action.clientSecret};
      const existing=await credential<{clientId:string}>(env,appScope,'google');
      if(existing&&existing.clientId!==client.clientId&&await db.prepare("SELECT 1 FROM provider_accounts WHERE provider='google'").first())
        fail(409,'Disconnect existing Google grants before changing the OAuth client');
      await db.batch([await saveCredential(env,appScope,'google',user,client),audit(db,b,user,'google.client','website',id)]);break;
    }
    case 'oauth':return respond(await googleStart(c));
    case 'properties':{
      const {ga4,gsc}=await properties(c);
      return respond({ga4,gsc});
    }
    case 'property':{
      network(c.site);
      const {provider,property}=action;
      const list=await properties(c,provider==='ga4'?property:undefined,provider==='gsc');
      if(provider==='gsc'?!list.gsc.includes(property):!list.ga4.some(p=>p.id===property))fail(403,'Property is not authorized for this site');
      await db.batch([connect(db,id,provider,'pending',{property,accountId:list.accountId}),
        audit(db,b,user,'google.property','website',id,{provider,property})]);
      await synchronize(env,c.site,provider,28,user);break;
    }
    case 'revoke-google':
      await disconnectGoogle(env,user,true);await audit(db,b,user,'google.revoke','website',id).run();break;
    case 'github-manifest':return respond(await appManifest(c));
    case 'github':
      await registerGithub(c,{id:action.id,pem:action.pem,slug:''});break;
    case 'model': await saveModel(c,action);break;
    case 'wordpress': await connectWordPress(c,{host:action.host,username:action.username,password:action.password});break;
    case 'cloudflare':
      if(action.confirmDomain!==c.site.canonical_domain)fail(409,'Verify the reporting domain.');
      await linkCloudflare(c,action.key);break;
    case 'clarity':{
      network(c.site);
      const mismatch='Check the Clarity project against the saved reports and website tag before connecting.';
      const conflict=await db.prepare(`SELECT 1 FROM clarity_project_evidence WHERE
        (website_id!=? AND project=lower(?)) OR (website_id=? AND source!='live' AND project!=lower(?))`)
        .bind(id,action.project,id,action.project).first();
      if(conflict)fail(409,mismatch);
      const period=rangeFor('clarity',3);
      const data=await clarity(env,c.site,action.key,3);
      const config={property:action.project};
      await db.batch([
        await saveCredential(env,id,'clarity',user,action.key),
        connect(db,id,'clarity',data.segments.length?'connected':'pending',config,true),
        insertMeasurements(db,id,'clarity',action.project,3,period,data),
        audit(db,b,user,'clarity.connect','website',id,{matchedRows:data.segments.length})]).catch(()=>fail(409,mismatch));
      break;
    }
    case 'disconnect':{
      const p=action.provider;
      if(p==='hostinger') await unplugHostinger(c);
      else if(p==='github'){
        requireAccess(c.admin);
        await db.batch([forget(env,appScope,p),audit(db,b,user,'github.disconnect','website',id)]);
      }else{
        await db.batch([connect(db,id,p,'disconnected'),forget(env,id,p),audit(db,b,user,'connection.remove','website',id,{provider:p})]);
      }
    }
  }
  return summary(c);
}
