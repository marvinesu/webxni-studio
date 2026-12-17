import {z} from 'zod';
import {pageSchema} from '../shared/astro';
import type {Job,JobResult} from '../shared/tasks';
import {auditPage,latestAudit,sourceReview} from './audit-site';
import {assertJob,checkTool,type Agent,type JobRow,type Task,task} from './agent-policy';
import {assist,localSummary} from './brain';
import {document} from './documents';
import {revision,writeRevision} from './content';
import {audit,fail,HttpError,rate} from './policy';
import {expireSubscriptions,type Site,type SiteContext} from './sites';
import {closeBaselines} from './impact';
import {synchronize} from './measurements';
import type {Env} from './router';

export const now=()=>Math.floor(Date.now()/1000);
export const jobView=(r:JobRow):Job=>({id:r.id,kind:r.kind,state:r.state,requestedBy:r.requested_by,agentId:r.agent_id,
  trigger:r.trigger_type,attempts:r.attempts,createdAt:r.created_at,nextAttempt:r.not_before,finishedAt:r.finished_at,
  error:r.last_error,result:r.result_json?JSON.parse(r.result_json):null});
export async function jobDetails(db:D1Database,id:string,siteId:string,agentId?:string){
  const record=await db.prepare('SELECT * FROM agent_runs WHERE id=? AND website_id=? AND (? IS NULL OR agent_id=?)')
    .bind(id,siteId,agentId??null,agentId??null).first<JobRow>();
  if(!record)fail(404,'Task not found');
  const history=await db.prepare('SELECT number,started_at AS started,ended_at AS ended,error FROM agent_attempts WHERE run_id=? ORDER BY number')
    .bind(id).all<{number:number;started:string;ended:string|null;error:string|null}>();
  return {...jobView(record),history:history.results};
}

function jobContext(env:Env,site:Site,job:JobRow):SiteContext{
  const origin=env.APP_ENV==='production'?'https://studio.webxni.com':env.APP_ENV==='preview'?
    'https://webxni-studio-preview.emarketwizdigit.workers.dev':'http://localhost:3000';
  return {env,site,db:env.WEBXNI_DB!,b:site.business_id,id:site.id,user:job.requested_by,owner:false,admin:false,edit:false,review:false,
    url:new URL(origin),request:new Request(origin),
    session:{userId:job.requested_by,email:'',displayName:'Website assistant',memberships:[],service:true}};
}

async function execute(env:Env,job:JobRow):Promise<JobResult>{
  const db=env.WEBXNI_DB!,{site,op}=await assertJob(db,job);
  const c=jobContext(env,site,job);
  switch(op.kind){
    case 'audit':{
      const a=await auditPage(env,site,op.path,job.trigger_type==='scheduled'?'scheduled':'manual');
      return {auditId:a.id,summary:'Reviewed '+a.page.url+' and sampled '+a.page.linkSample.length+' links. '+a.findings.length+' recommendations.',
        url:a.page.url,evidence:a.findings.map(f=>({source:f.source,url:f.url,observation:f.evidence})),suggestions:a.findings.map(f=>f.change)};
    }
    case 'research':{
      const sources=await sourceReview(env,site,op.path,op.sources);
      const [primary]=sources;
      const evidence=sources.map(s=>({source:'Public HTML',url:s.url.origin+s.url.pathname,
        observation:s.stats.headline+' · '+s.stats.words+' words in the extracted body · '+s.stats.description}));
      const next=[...new Set(sources.flatMap(s=>s.links))].filter(x=>!sources.some(s=>s.url.pathname===x));
      return {summary:'Source review · '+primary.stats.title,notes:primary.stats.description,url:evidence[0].url,
        evidence,suggestions:next.slice(0,8).map(x=>'Check supporting page '+x)};
    }
    case 'sync':{
      const totals=await synchronize(env,site,op.provider,op.days,job.trigger_type==='scheduled'?'scheduler':job.requested_by);
      return {summary:'Synchronized '+op.provider+' for '+op.days+' days',counts:totals};
    }
    case 'lead-summary':case 'media-summary':return localSummary(c,op.kind);
    case 'assist':return assist(c,job,op);
    case 'suggest':case 'draft':{
      const report=await latestAudit(db,site.id,op.auditId);
      const item=report?.findings.find(f=>f.code===op.code);
      if(!item||!report||Date.parse(report.page.checkedAt)<Date.now()-30*86400000)fail(409,'Select a recent finding from this website');
      const evidence=[{source:item.source,url:item.url,observation:item.evidence}];
      const out:JobResult={auditId:report.id,summary:item.title,notes:item.change,url:item.url,evidence};
      if(item.field&&item.value)out.proposal={title:item.title,field:item.field,before:report.page[item.field],after:item.value,metric:item.metric};
      if(op.kind==='suggest'&&!op.doc)return out;
      if(!op.doc)fail(400,'Select an imported page first');
      const doc=await document(c,op.doc);
      if(doc.head_revision!==op.parent)fail(409,'A new draft has been saved. Compare it before continuing.');
      if(doc.path!==new URL(item.url).pathname)fail(409,'The evidence belongs to a different page');
      const page=pageSchema.parse(JSON.parse(doc.head_revision?(await revision(c,doc,doc.head_revision)).page_json:doc.original));
      if(op.kind==='suggest'){
        if(!item.field||!item.value)fail(409,'This recommendation requires an editor to prepare the change.');
        if(page[item.field]!==report.page[item.field])fail(409,'The field changed after the audit. Recheck it before making a draft.');
        page[item.field]=item.value;
        if(doc.adapter==='wordpress'&&item.field==='title')page.headline=page.title;
      }
      await assertJob(db,job);
      const saved=await writeRevision(c,doc,op.kind==='draft'?op.page:page,doc.head_revision,
        op.kind==='draft'?op.summary:item.title,{id:job.agent_id??'studio-assistant',type:'agent',requester:job.requested_by,evidence});
      return {...out,doc:doc.id,revision:saved.id,hash:saved.hash};
    }
  }
}
export async function runOne(env:Env,id:string){
  const db=env.WEBXNI_DB!,key=crypto.randomUUID();
  // Only one execution may claim an attempt. Do not blindly repeat model
  // charges or write operations if a worker is interrupted.
  const job=await db.prepare(`UPDATE agent_runs SET state='running',lease_key=?,lease_until=unixepoch()+240,
    updated_at=CURRENT_TIMESTAMP,attempts=attempts+1 WHERE id=? AND state IN ('queued','retry') AND not_before<=unixepoch()
    AND attempts<3 RETURNING *`).bind(key,id).first<JobRow>();
  if(!job)return;
  await db.prepare('INSERT INTO agent_attempts(run_id,number) VALUES(?,?)').bind(id,job.attempts).run();
  let result:JobResult|null=null,error:string|null=null,again=false;
  try{
    result=await execute(env,job);
    await assertJob(db,job);
  }catch(e){
    error=e instanceof HttpError?e.message:e instanceof z.ZodError?'Review input values before retrying.':'The task could not finish. Check the source, permissions and connection.';
    again=job.attempts<3&&!['assist','draft','suggest'].includes(job.kind)&&(!(e instanceof HttpError)||e.status>=500||e.status===429);
  }
  const state=error?(again?'retry':'failed'):'completed';
  const statements=[db.prepare(`UPDATE agent_attempts SET ended_at=CURRENT_TIMESTAMP,error=? WHERE run_id=? AND number=?`)
    .bind(error,job.id,job.attempts),
    db.prepare(`UPDATE agent_runs SET state=?,lease_key=NULL,lease_until=NULL,updated_at=CURRENT_TIMESTAMP,result_json=?,last_error=?,
      not_before=unixepoch()+?,finished_at=CASE WHEN ?='retry' THEN NULL ELSE CURRENT_TIMESTAMP END
      WHERE id=? AND state='running' AND lease_key=?`)
      .bind(state,result?JSON.stringify(result):null,error,again?(job.attempts===1?300:1800):0,state,job.id,key)];
  await db.batch(statements);
}
export async function dispatch(c:SiteContext,op:Task,agent?:Agent) {
  await checkTool(c.db,c.site,op,agent);
  const subject=agent?.id??c.user;
  await rate(c.db,'tasks:'+subject+':'+c.id,18,600);
  const raw=c.request.headers.get('idempotency-key');
  if(raw&&!/^[a-zA-Z0-9_\-.]{8,90}$/.test(raw))fail(400,'Invalid Idempotency-Key');
  const id=crypto.randomUUID(),runKey=c.id+':'+subject+':'+(raw||id);
  const data=JSON.stringify(op);
  const insert=await c.db.prepare(`INSERT OR IGNORE INTO agent_runs(id,website_id,kind,trigger_type,requested_by,agent_id,run_key,options_json)
    VALUES(?,?,?,?,?,?,?,?) RETURNING id`).bind(id,c.id,op.kind,agent?'api':'manual',subject,agent?.id??null,runKey,data).first();
  if(!insert){
    const existing=await c.db.prepare('SELECT id,options_json FROM agent_runs WHERE run_key=? AND website_id=?').bind(runKey,c.id)
      .first<{id:string;options_json:string}>();
    if(!existing||data!==existing.options_json)fail(409,'Reuse an idempotency key only with the same request');
    return jobDetails(c.db,existing.id,c.id,agent?.id);
  }
  await audit(c.db,c.b,subject,'task.request','agent_run',id,{websiteId:c.id,kind:op.kind},agent?'agent':'user').run();
  await runOne(c.env,id);
  return jobDetails(c.db,id,c.id,agent?.id);
}

export async function runScheduled(env:Env) {
  const db=env.WEBXNI_DB;if(!db)return;
  await expireSubscriptions(db);
  await db.batch([
    db.prepare('DELETE FROM oauth_requests WHERE expires_at<unixepoch()'),
    db.prepare('DELETE FROM request_limits WHERE expires_at<unixepoch()-300'),
    db.prepare("UPDATE site_agents SET state='revoked' WHERE state!='revoked' AND expires_at<=unixepoch()"),
    db.prepare(`UPDATE agent_attempts SET error='Execution lease expired',ended_at=CURRENT_TIMESTAMP WHERE ended_at IS NULL AND
      run_id IN (SELECT id FROM agent_runs WHERE state='running' AND lease_until<unixepoch())`),
    db.prepare(`UPDATE agent_runs SET state=CASE WHEN attempts<3 AND kind IN ('audit','research','sync','lead-summary','media-summary')
      THEN 'retry' ELSE 'failed' END,lease_key=NULL,last_error='Execution lease expired. Verify completed changes before retrying.',
      updated_at=CURRENT_TIMESTAMP WHERE state='running' AND lease_until<unixepoch()`),
  ]);
  const rows=await db.prepare(`SELECT * FROM site_schedules WHERE enabled=1 AND next_run<=unixepoch() AND website_id IN (SELECT id FROM operational_sites)
    ORDER BY next_run LIMIT 8`).all<{id:string;website_id:string;actor_id:string;agent_id:string|null;next_run:number;options_json:string;kind:string}>();
  for(const row of rows.results){
    const key='scheduled:'+row.id+':'+row.next_run;
    await db.batch([
      db.prepare(`INSERT OR IGNORE INTO agent_runs(id,website_id,kind,trigger_type,requested_by,agent_id,schedule_id,run_key,options_json)
        SELECT ?,website_id,json_extract(options_json,'$.kind'),'scheduled',actor_id,agent_id,id,?,options_json FROM site_schedules
        WHERE id=? AND next_run=? AND enabled=1`).bind(crypto.randomUUID(),key,row.id,row.next_run),
      db.prepare('UPDATE site_schedules SET next_run=unixepoch()+3600*interval_hours WHERE id=? AND next_run=?').bind(row.id,row.next_run)]);
  }
  const work=await db.prepare(`SELECT id FROM agent_runs WHERE state IN ('queued','retry') AND not_before<=unixepoch()
    AND attempts<3 ORDER BY not_before,created_at LIMIT 3`).all<{id:string}>();
  for(const j of work.results)await runOne(env,j.id);
  await closeBaselines(env);
}
