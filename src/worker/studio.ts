import {clarityList,reviewClarity} from './clarity-review';
import {sharedModelSettings} from './shared-models';
import {recovery} from './recovery';
import {reviewPackage} from './review-package';
import {keywords} from './keywords';
import {editMediaDetails} from './media';
import {cloudflarePortfolio} from './cloudflare-match';
import {googlePortfolio} from './google-match';
import {existingInbox} from './existing-inboxes';
import {priorities} from './priorities';
import {coverage} from './coverage';
import {importDigests} from './digests';
import {lab} from './lab';
import {runtime} from './runtime';
import {intakeSettings} from './intake';
import {releases} from './release';
import {buildFile} from './build-package';
import {z} from 'zod';
import {audit,isAdmin,readBody,requireAccess} from './policy';
import {automation} from './gateway';
import {latestAudit} from './audit-site';
import {content} from './content';
import { connections } from './connections';
import {registryLookup} from './registry';
import { measurementRoute } from './measurements';
import {reviewPosts} from './public-posts';
import {elementor} from './elementor';
import {wpList} from './wordpress';
import type {Env} from './router';
import {active, context, operations, portfolio} from './sites';
import {fail, rate, respond, type Session} from './policy';

export const studioRoute=/^\/api\/businesses\/([a-z0-9-]+)\/websites\/([a-z0-9-]+)\/studio\/([a-zA-Z0-9_./-]+)$/;

export async function studio(request:Request,env:Env,session:Session,match:RegExpMatchArray|null) {
  if(!match) {
    if(new URL(request.url).searchParams.get('view')==='priorities'){
      if(request.method!=='GET')fail(405,'Priorities are read only.');
      return priorities(env,session);
    }
    if(new URL(request.url).searchParams.get('view')==='models')return sharedModelSettings(request,env,session);
    if(request.method==='POST'){
      if(new URL(request.url).searchParams.get('view')==='cloudflare')return cloudflarePortfolio(request,env,session);
      if(new URL(request.url).searchParams.get('view')==='google')return googlePortfolio(request,env,session);
      requireAccess(isAdmin(session));
      const db=env.WEBXNI_DB;
      if(!db)fail(503,'Database unavailable');
      const details=z.object({name:z.string().trim().min(2).max(100),industry:z.string().trim().min(2).max(80)}).strict().parse(await readBody(request));
      const business='business-'+crypto.randomUUID().slice(0,12);
      await db.batch([db.prepare("INSERT INTO businesses(id,organization_id,name,slug,industry,status) VALUES(?,'webxni',?,?,?,'setup')")
        .bind(business,details.name,business,details.industry), audit(db,business,session.userId,'business.create','business',business)]);
      return respond({business},201);
    }
    if(new URL(request.url).searchParams.get('view')==='clarity')return clarityList(env,session);
    if(new URL(request.url).searchParams.get('view')==='coverage')return coverage(env,session);
    return portfolio(env,session);
  }
  const [,business,website,action]=match;
  const c=await context(request,env,session,business,website);
  if(request.method==='POST')await rate(c.db,'studio:'+c.user+':'+c.id,90);
  if(action==='clarity-snapshots')return reviewClarity(c);
  if(action==='recovery')return recovery(c);
  if(action==='operations')return operations(c);
  if(action==='runtime')return runtime(c);
  if(action==='connections')return connections(c);
  if(action==='agent' && c.site.state!=='deleted') return automation(c);
  active(c.site);
  if(action==='audit'&&request.method==='GET')return respond({audit:await latestAudit(c.db,c.id,c.url.searchParams.get('id')??undefined)});
  if(action==='discovery'&&request.method==='GET'){
    const row=await c.db.prepare('SELECT report FROM discovery_reports WHERE website_id=? ORDER BY rowid DESC LIMIT 1').bind(c.id).first<string>('report');
    return respond({discovery:row?JSON.parse(row):null});
  }
  if(action==='registry'&&request.method==='POST')return registryLookup(c);
  if(action==='keywords')return keywords(c);
  if(action==='media-details'&&request.method==='POST')return editMediaDetails(c);
  if(action==='digests'&&request.method==='POST')return importDigests(c);
  if(action==='lab')return lab(c);
  if(action==='existing-inbox')return existingInbox(c);
  if(action==='inbox')return intakeSettings(c);
  if(action==='review-package'&&request.method==='POST')return reviewPackage(c);
  if(action==='release')return releases(c);
  if(action.startsWith('build/')&&request.method==='GET')return buildFile(c,action);
  if(action==='editor') return content(c);
  if(action==='measurements')return measurementRoute(c);
  if(action==='elementor')return elementor(c);
  if(action==='wordpress-public'&&request.method==='POST')return reviewPosts(c);
  if(action==='wordpress'&&request.method==='GET')return wpList(c);
  fail(404,'Unknown website action');
}
