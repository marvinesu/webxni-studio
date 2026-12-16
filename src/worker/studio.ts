import {automation} from './gateway';
import {latestAudit} from './audit-site';
import {content} from './content';
import { connections } from './connections';
import { measurementRoute } from './measurements';
import {wpList} from './wordpress';
import type {Env} from './router';
import {active, context, operations, portfolio} from './sites';
import {fail, rate, respond, type Session} from './policy';

export const studioRoute=/^\/api\/businesses\/([a-z0-9-]+)\/websites\/([a-z0-9-]+)\/studio\/([a-z0-9/-]+)$/;

export async function studio(request:Request,env:Env,session:Session,match:RegExpMatchArray|null) {
  if(!match) {
    if(request.method!=='GET')fail(405,'Use GET');
    return portfolio(env,session);
  }
  const [,business,website,action]=match;
  const c=await context(request,env,session,business,website);
  if(request.method==='POST')await rate(c.db,'studio:'+c.user+':'+c.id,90);
  if(action==='operations')return operations(c);
  if(action==='connections')return connections(c);
  if(action==='agent' && c.site.state!=='deleted') return automation(c);
  active(c.site);
  if(action==='audit'&&request.method==='GET')return respond({audit:await latestAudit(c.db,c.id,c.url.searchParams.get('id')??undefined)});
  if(action==='discovery'&&request.method==='GET'){
    const row=await c.db.prepare('SELECT report FROM discovery_reports WHERE website_id=? ORDER BY rowid DESC LIMIT 1').bind(c.id).first<string>('report');
    return respond({discovery:row?JSON.parse(row):null});
  }
  if(action==='editor') return content(c);
  if(action==='measurements')return measurementRoute(c);
  if(action==='wordpress'&&request.method==='GET')return wpList(c);
  fail(404,'Unknown website action');
}
