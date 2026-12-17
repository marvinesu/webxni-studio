import {taskSchema} from '../shared/agent-requests';
import {z} from 'zod';
import {pageSchema,publicPath} from '../shared/astro';
import {scopes,type Scope,type Profile,type JobKind} from '../shared/tasks';
import {fail,requireAccess} from './policy';
import {allowedAuditPath,knownPage} from './lab';
import {active,findSite,network,type Site} from './sites';

export const scope=z.enum(scopes);
export const kinds=z.enum(['audit','research','suggest','draft','assist','sync','media-summary','lead-summary']);
export const task=taskSchema(pageSchema,publicPath);
export type Task=z.infer<typeof task>;
export const profileSchema=z.object({
  enabled:z.boolean(),provider:z.enum(['none','openai','anthropic']),
  facts:z.string().trim().max(4000),voice:z.string().trim().max(600),restrictions:z.string().trim().max(1200),
  tools:z.array(kinds).max(8).transform(v=>[...new Set(v)]),
}).strict();
export const defaultProfile:Profile={enabled:false,provider:'none',facts:'',voice:'',restrictions:'',
  tools:['audit','research','suggest','draft']};
export type Agent={id:string;website_id:string;label:string;scopes_json:string;created_by:string;expires_at:number;state:string;service_hash:string|null};
export type JobRow={id:string;website_id:string;kind:JobKind;options_json:string;trigger_type:'api'|'manual'|'scheduled';requested_by:string;
  agent_id:string|null;schedule_id:string|null;state:string;attempts:number;lease_key:string|null;not_before:number;
  result_json:string|null;last_error:string|null;created_at:string;finished_at:string|null};
export function permissionsFor(op:Task):Scope[]{
  switch(op.kind){
    case 'audit': return ['audit:run','analytics:read'];
    case 'research':return ['research:run'];
    case 'media-summary':return ['media:read'];
    case 'lead-summary':return ['leads:summary'];
    case 'draft':return ['draft:write','analytics:read','site:read'];
    case 'suggest':return op.doc?['draft:write','analytics:read','site:read']:['draft:write','analytics:read'];
    case 'sync':return [];
    case 'assist':{
      const list:Scope[]=['model:run','analytics:read','research:run'];
      if(op.purpose==='media')list.push('media:read');
      if(op.purpose==='leads')list.push('leads:summary');
      if(['page','event','article'].includes(op.purpose))list.push('draft:write');
      if(['page','event'].includes(op.purpose))list.push('site:read');
      return list;
    }
  }
}
export async function profile(db:D1Database,id:string){
  const row=await db.prepare('SELECT enabled,config_json FROM assistant_profiles WHERE website_id=?')
    .bind(id).first<{enabled:number;config_json:string}>();
  return row?profileSchema.parse({...JSON.parse(row.config_json),enabled:!!row.enabled}):defaultProfile;
}
export async function agentById(db:D1Database,id:string,site:string){
  const agent=await db.prepare("SELECT * FROM site_agents WHERE id=? AND website_id=? AND state='active' AND expires_at>unixepoch()")
    .bind(id,site).first<Agent>();
  if(!agent)fail(403,'This agent is not active for the website');
  return agent;
}
export const requireScopes=(a:Agent,required:Scope[])=>{
  const grants=JSON.parse(a.scopes_json) as Scope[];
  requireAccess(required.every(s=>grants.includes(s)),'Missing agent permission');
};
export async function checkTool(db:D1Database,site:Site,op:Task,agent?:Agent|null,scheduled=false){
  active(site);
  if(op.kind==='sync'&&op.provider==='cloudflare'&&![7,28].includes(op.days))fail(400,'Use a 7 or 28 day Cloudflare period.');
  if('path'in op)allowedAuditPath(op.path);
  if(!['media-summary','lead-summary'].includes(op.kind))network(site);
  if(agent){
    requireAccess(agent.website_id===site.id&&op.kind!=='sync','This provider action requires the owner');
    requireScopes(agent,permissionsFor(op));
  }
  if(agent||op.kind==='assist'||scheduled&&op.kind!=='sync'){
    const config=await profile(db,site.id);
    requireAccess(config.enabled&&config.tools.includes(op.kind),'This task is disabled in site settings');
    if(op.kind==='suggest'&&op.doc)requireAccess(config.tools.includes('draft'),'Page drafts are disabled in site settings');
    if(op.kind==='assist'){
      requireAccess(config.tools.includes('research'),'Source review is disabled in site settings');
      if(config.provider==='none')fail(409,'Choose and connect an AI provider first.');
      if(op.purpose==='leads')requireAccess(config.tools.includes('lead-summary'),'Lead summaries are disabled in site settings');
      if(op.purpose==='media')requireAccess(config.tools.includes('media-summary'),'Media inventory is disabled in site settings');
      if(['page','event','article'].includes(op.purpose))requireAccess(config.tools.includes('draft'),'Drafts are disabled in site settings');
      if(!['page','event'].includes(op.purpose)&&(op.doc!==undefined||op.parent!==undefined))fail(400,'This request does not take a document');
    }
  }
  if('path'in op)await knownPage(db,site.id,op.path);
  if('sources' in op&&op.sources?.length){
    if(new Set([op.path,...op.sources]).size!==op.sources.length+1)fail(400,'Choose distinct supporting pages.');
    for(const path of op.sources)await knownPage(db,site.id,allowedAuditPath(path));
  }
}
export async function assertJob(db:D1Database,job:JobRow){
  const site=await findSite(db,job.website_id);
  if(!site)fail(404,'Site unavailable');
  if(!job.lease_key||!await db.prepare(`SELECT 1 FROM agent_runs r LEFT JOIN site_schedules s ON s.id=r.schedule_id
    WHERE r.id=? AND r.lease_key=? AND r.state='running' AND r.lease_until>unixepoch() AND (r.schedule_id IS NULL OR s.enabled=1)`)
    .bind(job.id,job.lease_key).first())fail(409,'Task cancelled or lease expired');
  const agent=job.agent_id?await agentById(db,job.agent_id,site.id):null;
  if(!agent){
    const permission=await db.prepare(`SELECT 1 FROM studio_memberships m JOIN users u ON u.id=m.user_id WHERE u.id=? AND u.status='active'
      AND ((role='webxni_admin' AND business_id IS NULL) OR
      (business_id=? AND (role='business_owner' OR (role='editor' AND (website_id IS NULL OR website_id=?) AND ?='manual' AND ? NOT IN ('sync','assist')))))`)
      .bind(job.requested_by,site.business_id,site.id,job.trigger_type,job.kind).first();
    if(!permission)fail(403,'The requesting user no longer has permission');
  }
  const op=task.parse(JSON.parse(job.options_json));
  await checkTool(db,site,op,agent,job.trigger_type==='scheduled');
  return {site,op};
}
