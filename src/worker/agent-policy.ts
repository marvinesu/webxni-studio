import {z} from 'zod';
import {pageSchema,publicPath} from '../shared/astro';
import {scopes,type Scope,type Profile,type JobKind} from '../shared/tasks';
import {fail,requireAccess} from './policy';
import {allowedAuditPath} from './audit-site';
import {active,findSite,network,type Site} from './sites';

export const scope=z.enum(scopes);
export const kinds=z.enum(['audit','research','suggest','draft','assist','sync','media-summary','lead-summary']);
const path=publicPath.default('/');
const text=z.string().trim().min(4).max(300);
const uuid=z.uuid();
export const task=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('audit'),path}).strict(),
  z.object({kind:z.literal('research'),path}).strict(),
  z.object({kind:z.literal('suggest'),auditId:uuid,code:z.string().regex(/^[a-z0-9-]{1,50}$/),doc:uuid.optional(),parent:uuid.nullable().optional()}).strict(),
  z.object({kind:z.literal('draft'),doc:uuid,parent:uuid.nullable(),summary:text,page:pageSchema,
    auditId:uuid,code:z.string().regex(/^[a-z0-9-]{1,50}$/)}).strict(),
  z.object({kind:z.literal('assist'),path,purpose:z.enum(['analysis','article','page','event','leads','media']),
    prompt:z.string().trim().min(5).max(1600),doc:uuid.optional(),parent:uuid.nullable().optional()}).strict(),
  z.object({kind:z.literal('sync'),provider:z.enum(['gsc','ga4','clarity']),days:z.number().int()}).strict(),
  z.object({kind:z.literal('media-summary')}).strict(),
  z.object({kind:z.literal('lead-summary')}).strict(),
]);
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
    case 'draft':case 'suggest':return ['draft:write','analytics:read'];
    case 'sync':return [];
    case 'assist':{
      const list:Scope[]=['model:run','analytics:read','research:run'];
      if(op.purpose==='media')list.push('media:read');
      if(op.purpose==='leads')list.push('leads:summary');
      if(['page','event','article'].includes(op.purpose))list.push('draft:write');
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
  if('path'in op)allowedAuditPath(op.path);
  if(!['media-summary','lead-summary'].includes(op.kind))network(site);
  if(agent){
    requireAccess(agent.website_id===site.id&&op.kind!=='sync','This provider action requires the owner');
    requireScopes(agent,permissionsFor(op));
  }
  if(agent||op.kind==='assist'||scheduled&&op.kind!=='sync'){
    const config=await profile(db,site.id);
    requireAccess(config.enabled&&config.tools.includes(op.kind),'This task is disabled in site settings');
    if(op.kind==='assist'&&config.provider==='none')fail(409,'Choose and connect an AI provider first.');
  }
  if('path'in op&&op.path!=='/') {
    const known=await db.prepare(`SELECT id FROM site_documents WHERE website_id=? AND path=?
      UNION ALL SELECT id FROM discovery_reports r WHERE r.website_id=? AND EXISTS (
        SELECT 1 FROM json_each(r.report,'$.pages') x WHERE json_extract(x.value,'$.path')=?) LIMIT 1`)
      .bind(site.id,op.path,site.id,op.path).first();
    if(!known)fail(403,'Discover or import this page before requesting a task');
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
      (business_id=? AND (role='business_owner' OR (role='editor' AND (website_id IS NULL OR website_id=?) AND ?='manual' AND ?!='sync'))))`)
      .bind(job.requested_by,site.business_id,site.id,job.trigger_type,job.kind).first();
    if(!permission)fail(403,'The requesting user no longer has permission');
  }
  const op=task.parse(JSON.parse(job.options_json));
  await checkTool(db,site,op,agent,job.trigger_type==='scheduled');
  return {site,op};
}
