import {claritySnapshots} from './clarity-review';
import {routeChecks} from './route-check';
import {postReview,publicPostMetrics} from './public-posts';
import {latestCloudflare} from './cloudflare';
import {digests} from './digests';
import {allowedAuditPath,knownPage,lab,publicTaskPath} from './lab';
import {uploadAgentMedia} from './media';
import {z} from 'zod';
import {accessIdentity,isLocal} from './access';
import {active,findSite,type SiteContext} from './sites';
import {audit,digest,fail,rate,readBody,requireAccess,respond} from './policy';
import type {Env} from './router';
import {nonce} from './vault';
import {agentById,checkTool,profile,profileSchema,requireScopes,scope,task,type Agent,type JobRow} from './agent-policy';
import {dispatch,jobDetails,jobView,now,runOne} from './jobs';
import {snapshots} from './measurements';
import {latestAudit} from './audit-site';
import {adapterFor,document} from './documents';
import {revision} from './content';

const uuid=z.uuid();
const setup=z.discriminatedUnion('action',[
 z.object({action:z.literal('issue'),label:z.string().trim().min(2).max(70),scopes:z.array(scope).min(1).max(10),
   days:z.number().int().min(1).max(90),serviceId:z.string().trim().max(200).optional()}).strict(),
 z.object({action:z.literal('key'),id:uuid,state:z.enum(['active','paused','revoked'])}).strict(),
 z.object({action:z.literal('profile'),profile:profileSchema}).strict(),
 z.object({action:z.literal('schedule'),task,intervalHours:z.number().int().min(1).max(720)}).strict(),
 z.object({action:z.literal('toggle'),id:uuid,enabled:z.boolean()}).strict(),
 z.object({action:z.literal('run'),task}).strict(),
 z.object({action:z.literal('retry'),id:uuid}).strict(),
]);
async function sourcePaths(c:SiteContext){
  if(!c.site.enabled||!c.site.authorized)return [];
  const {results}=await c.db.prepare(`SELECT path FROM site_documents WHERE website_id=?
    UNION SELECT json_extract(j.value,'$.path') FROM
      (SELECT report FROM discovery_reports WHERE website_id=? AND json_extract(report,'$.domain')=?
        AND json_extract(report,'$.state') IN ('ready','partial') ORDER BY rowid DESC LIMIT 1) r, json_each(r.report,'$.pages') j
    UNION SELECT json_extract(j.value,'$.path') FROM wordpress_public_reports w, json_each(w.report,'$.rows') j
      WHERE w.website_id=? AND w.domain=? AND EXISTS(SELECT 1 FROM site_inventory i WHERE i.website_id=w.website_id AND i.platform='wordpress')
    ORDER BY path LIMIT 300`).bind(c.id,c.id,c.site.canonical_domain,c.id,c.site.canonical_domain).all<{path:string}>();
  return [...new Set(['/',...results.map(row=>row.path).filter(publicTaskPath)])];
}
async function billingFor(c:SiteContext,provider:string){
  if(!c.owner||provider==='none')return null;
  const row=await c.db.prepare(`SELECT json_extract(s.public_config,'$.model') model,
    json_extract(s.public_config,'$.dailyRuns') dailyRuns,json_extract(s.public_config,'$.shared') shared,
    EXISTS(SELECT 1 FROM shared_model_grants g JOIN shared_models m ON m.generation=g.generation
      JOIN agency_admins a ON a.id=m.owner_id JOIN verified_agency_sites w ON w.id=g.website_id
      WHERE g.website_id=s.website_id AND g.provider=s.provider AND a.id=? AND m.generation=json_extract(s.public_config,'$.generation')
        AND g.business_id=w.business_id AND g.domain=w.canonical_domain) managed
    FROM site_connections s WHERE s.website_id=? AND s.provider=? AND s.state='connected'`)
    .bind(c.user,c.id,provider).first<{model:string;dailyRuns:number|null;shared:number;managed:number}>();
  return row?{model:row.model,dailyRuns:row.dailyRuns,shared:!!row.shared,canRun:!row.shared||!!row.managed}:null;
}
async function authorizePaidSchedule(c:SiteContext){
  const provider=(await profile(c.db,c.id)).provider;
  const billing=await billingFor(c,provider);
  requireAccess(billing?.canRun,'Connect your own provider or ask the agency administrator to schedule this model.');
}
async function status(c:SiteContext){
  const {db,id}=c;
  const config=await profile(db,id);
  const jobs=await db.prepare('SELECT * FROM agent_runs WHERE website_id=? ORDER BY rowid DESC LIMIT 30').bind(id).all<JobRow>();
  const keys=c.owner?(await db.prepare(`SELECT id,label,state,last_seen lastSeen,expires_at expiresAt,scopes_json FROM site_agents
    WHERE website_id=? ORDER BY rowid DESC LIMIT 40`).bind(id)
    .all<{id:string;label:string;state:string;lastSeen:string|null;expiresAt:number;scopes_json:string}>()).results
    .map(({scopes_json,...entry})=>({...entry,scopes:JSON.parse(scopes_json)})):[];
  const schedules=await db.prepare(`SELECT id,kind,interval_hours intervalHours,enabled,next_run nextRun,options_json
    FROM site_schedules WHERE website_id=? ORDER BY kind`).bind(id).all<{id:string;kind:string;options_json:string}>();
  return respond({billing:await billingFor(c,config.provider),sources:c.edit?await sourcePaths(c):[],profile:c.owner?config:{...config,facts:'',voice:'',restrictions:''},keys,
    schedules:schedules.results.map(({options_json,...r})=>({...r,options:c.owner?JSON.parse(options_json):{}})),jobs:jobs.results.map(jobView)});
}

export async function automation(c:SiteContext){
  const {request,url,db,id,b,user}=c;
  if(request.method==='GET'){
    const job=url.searchParams.get('job');
    return job?respond(await jobDetails(db,uuid.parse(job),id)):status(c);
  }
  const op=setup.parse(await readBody(request,280000));
  if(op.action==='run'){
    requireAccess(c.edit);
    if(op.task.kind==='sync'||op.task.kind==='assist')requireAccess(c.owner,'Only an owner may request a paid model or refresh credentials');
    return respond(await dispatch(c,op.task));
  }
  requireAccess(c.owner,'Only owners can configure an agent');
  if(op.action==='issue'){
    active(c.site);
    const service=op.serviceId?.trim();
    if(!isLocal(url)&&(!service||!/^[a-z0-9-]{6,140}\.access$/i.test(service)))fail(400,'Enter the Access service token Client ID for this agent');
    const key='wxa_'+nonce(),keyId=crypto.randomUUID(),expires=now()+op.days*86400;
    const grants=[...new Set(op.scopes)];
    await db.batch([
      db.prepare(`INSERT INTO site_agents(id,website_id,label,token_hash,scopes_json,created_by,expires_at,service_hash)
        VALUES(?,?,?,?,?,?,?,?)`).bind(keyId,id,op.label,await digest(key),JSON.stringify(grants),user,expires,service?await digest(service):null),
      audit(db,b,user,'agent.issue','agent',keyId,{websiteId:id,grants,expires})]);
    return respond({token:key,id:keyId,expiresAt:expires},201);
  }
  if(op.action==='key'){
    const entry=await db.prepare("SELECT state,expires_at FROM site_agents WHERE id=? AND website_id=?").bind(op.id,id)
      .first<{state:string;expires_at:number}>();
    if(!entry)fail(404,'Agent not found');
    if(entry.state==='revoked'||(op.state==='active'&&entry.expires_at<=now()))fail(409,'Expired and revoked keys cannot be reactivated');
    if(op.state==='active')active(c.site);
    await db.batch([db.prepare("UPDATE site_agents SET state=? WHERE id=? AND website_id=? AND state!='revoked'").bind(op.state,op.id,id),
      audit(db,b,user,'agent.'+op.state,'agent',op.id,{websiteId:id})]);
  }
  if(op.action==='profile'){
    active(c.site);
    const statements=[db.prepare(`INSERT INTO assistant_profiles(website_id,config_json,enabled,updated_by) VALUES(?,?,?,?)
      ON CONFLICT(website_id) DO UPDATE SET config_json=excluded.config_json,enabled=excluded.enabled,updated_by=excluded.updated_by,
      updated_at=CURRENT_TIMESTAMP`).bind(id,JSON.stringify(op.profile),+op.profile.enabled,user),
      audit(db,b,user,'assistant.settings','website',id,{provider:op.profile.provider,enabled:op.profile.enabled,tools:op.profile.tools})];
    if(!op.profile.enabled)statements.push(db.prepare("UPDATE site_schedules SET enabled=0 WHERE website_id=? AND json_extract(options_json,'$.kind')!='sync'").bind(id),
      db.prepare("UPDATE agent_runs SET state='cancelled',lease_key=NULL,finished_at=CURRENT_TIMESTAMP WHERE website_id=? AND kind!='sync' AND state IN ('queued','retry','running')").bind(id));
    await db.batch(statements);
  }
  if(op.action==='schedule'){
    if(['draft','suggest'].includes(op.task.kind)||op.task.kind==='assist'&&['page','event'].includes(op.task.purpose))
      fail(409,'One-time revisions cannot be repeated');
    const interval=op.intervalHours;
    if(op.task.kind==='assist'&&interval<24||op.task.kind==='sync'&&interval<6)fail(400,'Allow 24 hours for models or 6 hours for metrics');
    await checkTool(db,c.site,op.task,null,true);
    if(op.task.kind==='assist')await authorizePaidSchedule(c);
    const scheduleKey=op.task.kind==='sync'?'sync-'+op.task.provider:op.task.kind;
    const prev=await db.prepare(`SELECT id FROM site_schedules WHERE website_id=? AND kind=?`).bind(id,scheduleKey).first<string>('id');
    const key=prev??crypto.randomUUID();
    await db.batch([
      db.prepare(`INSERT INTO site_schedules(id,website_id,actor_id,kind,options_json,interval_hours,next_run) VALUES(?,?,?,?,?,?,unixepoch())
        ON CONFLICT(website_id,kind) DO UPDATE SET options_json=excluded.options_json,interval_hours=excluded.interval_hours,
        actor_id=excluded.actor_id,agent_id=NULL,enabled=1,next_run=unixepoch()`)
        .bind(key,id,user,scheduleKey,JSON.stringify(op.task),interval),
      audit(db,b,user,'schedule.create','website',id,{kind:scheduleKey,interval})]);
  }
  if(op.action==='toggle'){
    const row=await db.prepare('SELECT * FROM site_schedules WHERE id=? AND website_id=?').bind(op.id,id).first<{options_json:string}>();
    if(!row)fail(404,'Schedule not found');
    if(op.enabled){
      const scheduled=task.parse(JSON.parse(row.options_json));
      await checkTool(db,c.site,scheduled,null,true);
      if(scheduled.kind==='assist')await authorizePaidSchedule(c);
    }
    const statements=[db.prepare('UPDATE site_schedules SET enabled=?,actor_id=?,next_run=unixepoch() WHERE id=? AND website_id=?')
      .bind(+op.enabled,user,op.id,id),audit(db,b,user,'schedule.toggle','website',id,{id:op.id,enabled:op.enabled})];
    if(!op.enabled)statements.push(db.prepare("UPDATE agent_runs SET state='cancelled',lease_key=NULL,finished_at=CURRENT_TIMESTAMP WHERE website_id=? AND schedule_id=? AND state IN ('queued','retry','running')")
      .bind(id,op.id));
    await db.batch(statements);
  }
  if(op.action==='retry'){
    const job=await db.prepare("SELECT * FROM agent_runs WHERE id=? AND website_id=? AND state IN ('retry','failed')").bind(op.id,id).first<JobRow>();
    if(!job)fail(409,'Only failed jobs can be retried');
    if(job.agent_id)await agentById(db,job.agent_id,id);
    if(job.attempts>=3||['draft','suggest','assist'].includes(job.kind))fail(409,'Review the prior result, then request a new job explicitly.');
    await db.batch([db.prepare("UPDATE agent_runs SET state='retry',not_before=unixepoch(),finished_at=NULL WHERE id=? AND state IN ('failed','retry')").bind(op.id),
      audit(db,b,user,'task.retry','agent_run',op.id,{websiteId:id})]);
    await runOne(c.env,op.id);
  }
  return status(c);
}

export async function gateway(request:Request,env:Env) {
  const db=env.WEBXNI_DB!;
  if(!db)fail(503,'Database unavailable');
  const url=new URL(request.url);
  const path=/^\/api\/v1\/sites\/([a-z0-9-]+)(?:\/(analytics|lab|audits|pages|jobs|media|leads|recommendations|drafts)(?:\/([a-f0-9-]{36}))?)?$/.exec(url.pathname);
  if(!path)fail(404,'Unknown agent endpoint');
  const [,id,resource,record]=path;
  const match=/^Bearer (wxa_[A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization')??'');
  if(!match)fail(401,'A Studio agent key is required');
  const local=isLocal(url)&&['test','development'].includes(env.APP_ENV??'');
  if(!local&&env.APP_ENV!=='preview'&&env.APP_ENV!=='production')fail(401,'Authentication required');
  const keyHash=await digest(match[1]);
  const row=await db.prepare(`SELECT * FROM site_agents WHERE token_hash=? AND website_id=? AND state='active' AND expires_at>unixepoch()`)
    .bind(keyHash,id).first<Agent>();
  if(!row)fail(403,'This agent cannot access the requested site');
  if(!local){
    const access=await accessIdentity(request,env.ACCESS_AUD);
    requireAccess(typeof access==='object'&&access&&'service'in access&&row.service_hash&&row.service_hash===await digest(access.service),'Access service identity mismatch');
  }
  const site=await findSite(db,id);
  if(!site)fail(404,'Website unavailable');
  active(site);
  await rate(db,'key:'+row.id,60);
  const cfg=await profile(db,id);
  requireAccess(cfg.enabled,'This assistant is paused');
  const c:SiteContext={request,env,url,db,site,id,b:site.business_id,user:row.id,owner:false,admin:false,edit:false,review:false,
    session:{userId:row.id,displayName:row.label,email:'',memberships:[],service:true}};
  const read=request.method==='GET';
  if(resource==='lab'&&!record&&(read||request.method==='POST')){
    requireScopes(row,[read?'analytics:read':'lab:write']);
    if(!read)requireAccess(cfg.tools.includes('audit'),'Browser reports require the audit tool.');
    const response=await lab(c,row.id);
    await db.prepare('UPDATE site_agents SET last_seen=CURRENT_TIMESTAMP WHERE id=?').bind(row.id).run();
    return response;
  }
  if(!read&&resource==='media'&&!record&&request.method==='POST'){
    requireScopes(row,['media:upload']);
    requireAccess(cfg.tools.includes('media-summary'),'Media access is disabled');
    return uploadAgentMedia(c,row.id);
  }
  if(!read&&(request.method!=='POST'||record||!['audits','jobs','recommendations','drafts'].includes(resource)))fail(405,'Method not allowed');
  if(record&&!['jobs','pages','audits'].includes(resource))fail(404,'Unknown resource');
  const note=async()=>db.batch([db.prepare('UPDATE site_agents SET last_seen=CURRENT_TIMESTAMP WHERE id=?').bind(row.id),
    audit(db,c.b,row.id,'gateway.'+(resource??'site'),'website',id,{method:request.method,record:record??null},'agent')]);
  if(!read){
    const body=await readBody(request,270_000);
    const kind={audits:'audit',drafts:'draft',recommendations:'suggest'}[resource];
    const op=task.parse(kind?{...z.record(z.string(),z.unknown()).parse(body),kind}:body);
    await checkTool(db,site,op,row);
    await note();
    return respond(await dispatch(c,op,row));
  }
  if(resource==='drafts')fail(405,'Send a draft with POST');
  if(resource==='jobs'){
    if(!record)fail(404,'Use a job ID');
    const result=await jobDetails(db,record,id,row.id);await note();return respond(result);
  }
  if(resource==='analytics'||resource==='audits'||resource==='recommendations'){
    requireScopes(row,['analytics:read']);await note();
    if(resource==='analytics'){
      const {leads,...metrics}=await snapshots(db,id,Number(url.searchParams.get('days')??28));
      const includeLeads=cfg.tools.includes('lead-summary')&&JSON.parse(row.scopes_json).includes('leads:summary');
      const cloudflare=await latestCloudflare(db,id,metrics.days),posts=await postReview(db,site);
      return respond({...metrics,...(cloudflare?{cloudflare}:{}),...(posts?{publicPosts:publicPostMetrics(posts)}:{}),
        ...(cloudflare||posts?{checks:await routeChecks(db,site)}:{}),...(includeLeads?{leads}:{}),claritySnapshots:await claritySnapshots(db,id),imports:await digests(db,id)});
    }
    const report=await latestAudit(db,id,record);
    if(record&&!report)fail(404,'Unknown audit');
    return respond(resource==='audits'?{audit:report}:{auditId:report?.id??null,recommendations:report?.findings??[]});
  }
  if(resource==='leads'||resource==='media'){
    const op=task.parse({kind:resource==='leads'?'lead-summary':'media-summary'});
    await checkTool(db,site,op,row);await note();
    return respond(await dispatch(c,op,row));
  }
  requireScopes(row,['site:read']);await note();
  if(resource==='pages'){
    if(record){
      const doc=await document(c,record);
      const page=doc.head_revision?(await revision(c,doc,doc.head_revision)).page_json:doc.original;
      return respond({id:doc.id,parent:doc.head_revision,page:JSON.parse(page)});
    }
    const items=await db.prepare(`SELECT id,path,title,head_revision parent FROM site_documents WHERE website_id=? ORDER BY path LIMIT 500`).bind(id).all();
    return respond({pages:items.results});
  }
  const requestedPath=url.searchParams.get('path');
  if(requestedPath!==null)await knownPage(db,id,allowedAuditPath(requestedPath));
  return respond({id,path:requestedPath,domain:site.canonical_domain,name:site.name,adapter:await adapterFor(c),verified:!!site.authorized,
    sources:cfg.tools.includes('research')&&JSON.parse(row.scopes_json).includes('research:run')?await sourcePaths(c):[],
    scopes:JSON.parse(row.scopes_json),reviewRequired:true,tools:cfg.tools.filter(x=>x!=='sync'),expiresAt:row.expires_at});
}
