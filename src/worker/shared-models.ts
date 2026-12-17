import {z} from 'zod';
import {dailyBudget,destinations,modelName,modelProvider,type Target,type ModelProvider,type AgencyInfo,type ModelSource,type SharedAccount} from '../shared/agency';
import type {Env} from './router';
import {fail,isAdmin,rate,readBody,requireAccess,respond,type Session} from './policy';
import {modelHeaders,modelOrigin,remote,accountScope,connect} from './providers';
import {saveCredential,unseal} from './vault';
import {publicDomain} from './public-site';

const selection=z.object({provider:modelProvider,targets:destinations,confirm:z.literal(true)});
const create=selection.extend({action:z.literal('share'),source:z.string().regex(/^[a-z0-9-]{1,128}$/),
  revision:z.string().min(1).max(40),model:modelName,dailyLimit:dailyBudget}).strict();
const control=z.object({provider:modelProvider,generation:z.uuid(),confirm:z.literal(true)});
const changes=z.discriminatedUnion('action',[
  create,selection.extend({action:z.literal('extend'),generation:z.uuid()}).strict(),
  control.extend({action:z.literal('limit'),dailyLimit:dailyBudget}).strict(),
  control.extend({action:z.literal('remove'),website:z.string().regex(/^[a-z0-9-]{1,128}$/).optional()}).strict(),
  z.object({action:z.literal('preferences'),clarity:z.union([z.email().max(254),z.literal('')])}).strict()
]);
type Config=z.infer<typeof create>;
type Operator={id:string;submitted_by:string};
const operatorName='studio-portfolio-operator';
async function eligible(db:D1Database){
  const view=await db.prepare(`SELECT s.id,s.canonical_domain domain,s.business_id businessId,s.platform,
    (SELECT json_group_array(c.provider) FROM site_connections c WHERE c.website_id=s.id
      AND c.state!='disconnected' AND c.provider IN ('anthropic','openai')) configured
    FROM verified_agency_sites s ORDER BY s.canonical_domain`).all<Target&{platform:string;configured:string}>();
  return view.results.filter(t=>publicDomain(t.domain)).map(t=>({...t,configured:JSON.parse(t.configured) as string[]}));
}
export async function accountHints(db:D1Database,session:Session) {
  if(!isAdmin(session))return;
  const account=await db.prepare(`SELECT a.email agency,coalesce(p.clarity_email,'') clarity
    FROM agency_admins a LEFT JOIN agency_preferences p ON p.owner_id=a.id WHERE a.id=?`).bind(session.userId)
    .first<{agency:string;clarity:string}>();
  requireAccess(account);
  return account;
}
async function agencyView(db:D1Database,session:Session){
  const hints=await accountHints(db,session);
  requireAccess(hints);
  const source=await db.prepare(`SELECT s.id,k.provider,k.updated_at revision,json_extract(c.public_config,'$.model') model
    FROM verified_agency_sites s JOIN site_credentials k ON k.scope=s.id AND k.updated_by=?
    JOIN site_connections c ON c.website_id=s.id AND c.provider=k.provider AND c.state='connected'
    WHERE k.provider IN ('anthropic','openai') AND coalesce(json_extract(c.public_config,'$.shared'),0)=0`)
    .bind(session.userId).all<ModelSource>();
  const models=await db.prepare(`SELECT m.provider,m.generation,m.model,m.daily_limit dailyLimit,m.owner_id=? managed,
    count(u.id) count,count(CASE WHEN u.id IS NOT NULL AND (u.input_tokens IS NULL OR u.output_tokens IS NULL) THEN 1 END) unreported,
    coalesce(sum(u.input_tokens),0) input,coalesce(sum(u.output_tokens),0) output,
    (SELECT count(*) FROM shared_model_grants g JOIN verified_agency_sites s ON s.id=g.website_id AND s.business_id=g.business_id
       AND s.canonical_domain=g.domain JOIN assistant_profiles p ON p.website_id=s.id AND p.enabled=1
       WHERE g.generation=m.generation AND json_extract(p.config_json,'$.provider')=m.provider
       AND EXISTS(SELECT 1 FROM agency_admins a WHERE a.id=m.owner_id)) active,
    (SELECT json_group_array(json_object('id',g.website_id,'businessId',g.business_id,'domain',g.domain))
      FROM shared_model_grants g WHERE g.generation=m.generation) domains
    FROM shared_models m LEFT JOIN model_usage u ON u.generation=m.generation AND u.request_day=date('now')
    GROUP BY m.generation ORDER BY m.provider`).bind(session.userId).all<Omit<SharedAccount,'domains'>&{domains:string}>();
  return respond({...hints,models:models.results.map(m=>({...m,domains:JSON.parse(m.domains)})),sources:source.results,
    available:await eligible(db)} satisfies AgencyInfo);
}
async function grants(db:D1Database,actor:string,targets:Target[],provider:ModelProvider,generation:string,operator?:Operator){
  const valid=await eligible(db);
  if(targets.some(t=>!valid.some(v=>v.id===t.id&&v.domain===t.domain&&v.businessId===t.businessId)))
    fail(409,'Review the selected websites. Each one needs a verified domain and an active account.');
  const list=JSON.stringify(targets),by=operator?.submitted_by??actor;
  const initial=JSON.stringify({provider,facts:'',voice:'',restrictions:'',
    tools:['audit','research','suggest','draft','assist','media-summary','lead-summary']});
  // Preserve existing instructions, restrictions, tools and pauses.
  // This does not issue any agent keys or start a schedule.
  return [
    db.prepare(`INSERT INTO shared_model_grants(website_id,business_id,domain,provider,generation,granted_by)
      SELECT json_extract(value,'$.id'),json_extract(value,'$.businessId'),json_extract(value,'$.domain'),?,?,?
      FROM json_each(?)`).bind(provider,generation,actor,list),
    db.prepare(`INSERT INTO assistant_profiles(website_id,config_json,enabled,updated_by)
      SELECT json_extract(value,'$.id'),?,1,? FROM json_each(?) WHERE true
      ON CONFLICT(website_id) DO NOTHING`).bind(initial,by,list),
    db.prepare(`INSERT INTO audit_events(id,organization_id,business_id,actor_id,actor_type,action,target_type,target_id,details_json)
      SELECT lower(hex(randomblob(16))),'webxni',json_extract(value,'$.businessId'),?,?,'model.share','website',
        json_extract(value,'$.id'),json_object('provider',?,'generation',?,'authorizedBy',?,'request',?,'domain',json_extract(value,'$.domain'))
      FROM json_each(?)`).bind(by,operator?'system':'user',provider,generation,actor,operator?.id??null,list)
  ];
}
async function commitBatch(db:D1Database,statements:D1PreparedStatement[]){
  try {await db.batch(statements);}
  catch{fail(409,'The selection changed, is already linked or has a pending model task. Refresh and review each website.');}
}
async function share(env:Env,actor:string,data:Config,operator?:Operator){
  const db=env.WEBXNI_DB!,{provider,model,revision,source,targets,dailyLimit}=data;
  if(!targets.some(t=>t.id===source))fail(409,'Include the website that owns the connection.');
  const sourceSql=`SELECT k.sealed FROM site_credentials k JOIN site_connections c ON c.website_id=k.scope AND c.provider=k.provider
    JOIN agency_admins a ON a.id=k.updated_by JOIN verified_agency_sites s ON s.id=k.scope
    WHERE k.scope=? AND k.provider=? AND k.updated_by=? AND k.updated_at=? AND c.state='connected'
    AND NOT EXISTS(SELECT 1 FROM site_schedules s WHERE s.website_id=k.scope AND s.kind='assist' AND s.enabled=1)
    AND json_extract(c.public_config,'$.model')=? AND coalesce(json_extract(c.public_config,'$.shared'),0)=0`;
  const bind=[source,provider,actor,revision,model];
  const sealed=await db.prepare(sourceSql).bind(...bind).first<string>('sealed');
  if(!sealed)fail(409,'Choose your own current, verified site connection and pause any paid schedules before sharing.');
  if(await db.prepare('SELECT 1 FROM shared_models WHERE provider=?').bind(provider).first())fail(409,'This provider is already shared.');
  const generation=crypto.randomUUID(),batch=await grants(db,actor,targets,provider,generation,operator);
  const key=await unseal<string>(env,source,provider,sealed);
  const check=await remote<{id?:string}>(env,provider,modelOrigin(provider)+'/models/'+model,{headers:modelHeaders(provider,key)});
  if(!check?.id||typeof check.id!=='string')fail(409,'The model is no longer available.');
  // Recheck the exact encrypted version after the network trip. A missing
  // SELECT result violates NOT NULL and aborts every change in this batch.
  const verified=`SELECT ? WHERE EXISTS (${sourceSql} AND k.sealed=?)
    AND (? IS NULL OR EXISTS (SELECT 1 FROM shared_model_requests
      WHERE id=? AND actor=? AND state='processing' AND expires>unixepoch() AND source_id=? AND source_revision=?
      AND provider=? AND model=? AND json(targets)=json(?) AND daily_limit IS ?))`;
  const request=operator?.id??null;
  await commitBatch(db,[
    db.prepare(`INSERT INTO shared_models(provider,generation,owner_id,model,daily_limit) VALUES(?,?,(${verified}),?,?)`)
      .bind(provider,generation,actor,...bind,sealed,request,request,actor,source,revision,provider,model,JSON.stringify(targets),dailyLimit,model,dailyLimit),
    await saveCredential(env,accountScope('model',generation),provider,actor,key),
    db.prepare('DELETE FROM site_credentials WHERE scope=? AND provider=? AND sealed=?').bind(source,provider,sealed),
    connect(db,source,provider,'disconnected'),...batch,
    ...(operator?[db.prepare(`UPDATE shared_model_requests SET state='completed',finished_at=CURRENT_TIMESTAMP WHERE id=? AND state='processing'`)
      .bind(operator.id)]:[])
  ]);
}
export async function sharedModelSettings(request:Request,env:Env,session:Session){
  requireAccess(isAdmin(session));
  const db=env.WEBXNI_DB;
  if(!db)fail(503,'Studio storage unavailable');
  if(request.method==='GET')return agencyView(db,session);
  const operator=session.userId;
  await accountHints(db,session);
  await rate(db,'agency-settings:'+operator,25,600);
  const op=changes.parse(await readBody(request,65_000));
  if(op.action==='preferences'){
    await db.prepare(`INSERT INTO agency_preferences(owner_id,clarity_email) VALUES(?,?)
      ON CONFLICT(owner_id) DO UPDATE SET clarity_email=excluded.clarity_email,updated_at=CURRENT_TIMESTAMP`).bind(operator,op.clarity.toLowerCase()).run();
  }else if(op.action==='share')await share(env,operator,op);
  else{
    const {generation,provider}=op;
    requireAccess(await db.prepare('SELECT 1 FROM shared_models WHERE provider=? AND generation=? AND owner_id=?')
      .bind(provider,generation,operator).first(),'The administrator who connected this account must authorize this change.');
    if(op.action==='extend')await commitBatch(db,await grants(db,operator,op.targets,provider,generation));
    else{
      const website=op.action==='remove'?op.website??null:null;
      const record=db.prepare(`INSERT INTO audit_events(id,organization_id,business_id,actor_id,actor_type,action,target_type,target_id,details_json)
        SELECT lower(hex(randomblob(16))),'webxni',business_id,?,'user',?,'website',website_id,?
        FROM shared_model_grants WHERE generation=? AND (? IS NULL OR website_id=?)`)
        .bind(operator,'model.'+op.action,JSON.stringify({provider,generation,...op.action==='limit'?{dailyLimit:op.dailyLimit}:{}}),generation,website,website);
      if(op.action==='limit')await db.batch([record,db.prepare('UPDATE shared_models SET daily_limit=? WHERE generation=?').bind(op.dailyLimit,generation),
        db.prepare(`UPDATE site_connections SET public_config=json_set(public_config,'$.dailyRuns',?),updated_at=CURRENT_TIMESTAMP
          WHERE provider=? AND json_extract(public_config,'$.generation')=?`).bind(op.dailyLimit,provider,generation)]);
      else await db.batch([record,website?db.prepare('DELETE FROM shared_model_grants WHERE website_id=? AND generation=?').bind(website,generation):
        db.prepare('DELETE FROM shared_models WHERE generation=? AND owner_id=?').bind(generation,operator)]);
    }
  }
  return agencyView(db,session);
}

// This queue is private to the operator and the worker. It exposes no request
// creation route to agents, service identities or browsers.
export async function applySharedRequest(env:Env) {
  const db=env.WEBXNI_DB;
  if(!db||!['production','test'].includes(env.APP_ENV??''))return;
  const row=await db.prepare(`UPDATE shared_model_requests SET state='processing'
    WHERE id=(SELECT id FROM shared_model_requests WHERE state='pending' AND submitted_by=? AND expires>unixepoch()
      AND expires<=unixepoch(created_at)+1800 ORDER BY created_at LIMIT 1) AND state='pending'
    RETURNING id,actor,submitted_by,provider,source_id,source_revision,model,targets,daily_limit`).bind(operatorName)
    .first<Operator&{actor:string;provider:string;source_id:string;source_revision:string;model:string;targets:string;daily_limit:number|null}>();
  if(!row){
    await db.prepare(`UPDATE shared_model_requests SET state='expired',finished_at=CURRENT_TIMESTAMP
      WHERE state IN ('pending','processing') AND expires<=unixepoch()`).run();
    return;
  }
  try{
    const op=create.parse({action:'share',provider:row.provider,source:row.source_id,revision:row.source_revision,
      model:row.model,targets:JSON.parse(row.targets),dailyLimit:row.daily_limit,confirm:true});
    await share(env,row.actor,op,{id:row.id,submitted_by:row.submitted_by});
  }catch{
    await db.prepare(`UPDATE shared_model_requests SET state='failed',reason='Review the original connection, active grants and provider availability.',
      finished_at=CURRENT_TIMESTAMP WHERE id=? AND state='processing'`).bind(row.id).run();
  }
}
