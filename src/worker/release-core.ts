import {staticRenderer} from './layout-profile';
import {audit,canPublish,digest,fail,requireAccess,respond} from './policy';
import type {ReleaseInfo,ReleaseKind,ReleaseList,ReleaseState} from '../shared/releases';
import {adapterFor,document,pilot,previewContent,renderer} from './documents';
import {pageSchema} from '../shared/astro';
import {revision} from './content';
import {type SiteContext,network} from './sites';
import {appScope,connection} from './providers';
import {snapshots} from './measurements';


export type Release={
  id:string;website_id:string;kind:ReleaseKind;state:ReleaseState;document_id:string|null;revision_id:string|null;
  content_hash:string;path:string;domain:string;repository:string|null;target_branch:string|null;branch:string|null;
  base_sha:string|null;head_sha:string|null;tree_sha:string|null;pr_number:number|null;run_id:number|null;artifact_id:number|null;
  artifact_digest:string|null;html_hash:string|null;expected_html:string|null;manifest_json:string;checks_json:string;
  created_at:string;created_by:string;approved_by:string|null;approved_sha:string|null;approved_digest:string|null;
  approved_at:string|null;requested_by:string|null;requested_at:string|null;published_at:string|null;merge_sha:string|null;
  baseline_id:string|null;previous_revision:string|null;error:string|null;
};
export type Reviewed={doc:string;revision:string;hash:string};
export type Confirm={confirmPath?:string;release:string;sha:string;digest:string;confirmDomain:string};
export const visibleStates=['ready','approved','merging','deploying','live'];

function wordPressInfo(r:Release):ReleaseInfo['wordpress']{
  if(r.kind!=='wordpress'||r.manifest_json==='{}')return undefined;
  const {draft,target,type,preview,reason,path}=JSON.parse(r.manifest_json);
  return {path:path??r.path,draft,target,type,preview,canPublish:!reason,reason};
}
export const toRelease=(r:Release):ReleaseInfo=>({
  id:r.id,kind:r.kind,state:r.state,doc:r.document_id,revision:r.revision_id,hash:r.content_hash,path:r.path,
  repository:r.repository,branch:r.branch,base:r.base_sha,head:r.head_sha,pr:r.pr_number,run:r.run_id,
  digest:r.artifact_digest,htmlHash:r.html_hash,merge:r.merge_sha,checks:JSON.parse(r.checks_json),error:r.error,
  created:r.created_at,author:r.created_by,approvedBy:r.approved_by,approvedAt:r.approved_at,submittedBy:r.requested_by,
  publishedAt:r.published_at,previous:r.previous_revision,wordpress:wordPressInfo(r),canPreview:visibleStates.includes(r.state)&&r.manifest_json!=='{}'
});
export async function release(c:SiteContext,id:string){
  const row=await c.db.prepare('SELECT * FROM site_releases WHERE id=? AND website_id=?').bind(id,c.id).first<Release>();
  if(!row)fail(404,'Release not found in this site');
  if(row.domain!==c.site.canonical_domain||row.kind!=='wordpress'&&
     (row.repository!==c.site.repository_full_name||row.target_branch!==c.site.production_branch))fail(409,'Release target changed.');
  return row;
}
export function owner(c:SiteContext,domain?:string){
  requireAccess(c.owner&&!c.session.service,'Website owner access required.');
  network(c.site);
  if(domain!==undefined&&domain!==c.site.canonical_domain)fail(409,'Type the canonical domain to confirm.');
}
export async function mapped(c:SiteContext){
  if(!pilot(c.site)||!c.site.authorized)return false;
  return !!await c.db.prepare(`SELECT 1 FROM site_inventory WHERE website_id=? AND platform='repository'
    AND domain_verified_at IS NOT NULL AND repository_verified_at IS NOT NULL AND deployment_verified_at IS NOT NULL
    AND length(verified_sha)=40`).bind(c.id).first();
}
export async function listReleases(c:SiteContext) {
  const {results}=await c.db.prepare(`SELECT id,kind,state,document_id,revision_id,content_hash,path,repository,branch,
   base_sha,head_sha,pr_number,run_id,artifact_digest,html_hash,merge_sha,checks_json,error,created_at,created_by,
   approved_by,approved_at,requested_by,published_at,previous_revision,CASE WHEN kind='wordpress' OR manifest_json='{}' THEN manifest_json ELSE '1' END manifest_json
   FROM site_releases WHERE website_id=? ORDER BY rowid DESC LIMIT 50`).bind(c.id).all<Release>();
  const app=!!await c.db.prepare("SELECT 1 FROM site_credentials WHERE scope=? AND provider='github'").bind(appScope).first();
  const adapter=await adapterFor(c);
  const wp=adapter==='wordpress'&&await connection<{canPublishPages:boolean;canPublishPosts:boolean;media:boolean}>(c.db,c.id,'wordpress');
  return respond({entries:results.map(toRelease),adapter,app:app&&adapter==='astro',environment:c.env.APP_ENV??'',
    canPublish:c.owner&&canPublish(c.env),targetVerified:wp?!!c.site.authorized:await mapped(c),
    wordpress:wp?{publishPages:wp.config.canPublishPages,publishPosts:wp.config.canPublishPosts,upload:wp.config.media}:undefined} satisfies ReleaseList);
}
export async function accepted(c:SiteContext,input:Reviewed){
  owner(c);
  const doc=await document(c,input.doc);
  const row=await revision(c,doc,input.revision);
  if(doc.head_revision!==row.id||row.state!=='accepted'||input.hash!==row.review_hash)
    fail(409,'Review and accept the current revision first.');
  const page=pageSchema.parse(JSON.parse(row.page_json));
  const {media}=await previewContent(c,doc,page);
  const hash=await digest(JSON.stringify([doc.id,doc.path,doc.template_hash,doc.source_hash,doc.adapter==='static'?staticRenderer:renderer,JSON.stringify(page),
    [...media.values()].map(a=>[a.id,a.content_sha256]).sort()]));
  if(hash!==input.hash)fail(409,'Review inputs have changed. Prepare a new revision.');
  const blogId=JSON.parse(doc.origin_data).blogId;
  if(blogId&&!await c.db.prepare(`SELECT 1 FROM blog_posts WHERE id=? AND website_id=?
    AND (stage='published' OR (stage='review' AND updated_at<=?))`).bind(blogId,c.id,row.created_at).first())
    fail(409,'The article changed. Prepare the current blog draft again.');
  return {doc,row,page,media};
}
export const identity=(r:Release)=>({doc:r.document_id!,revision:r.revision_id!,hash:r.content_hash});
export const event=(c:SiteContext,action:string,id:string,data:Record<string,unknown>={})=>
  audit(c.db,c.b,c.user,'release.'+action,'site_release',id,{websiteId:c.id,...data});
export async function reserve(c:SiteContext,kind:ReleaseKind,id:string,doc:Awaited<ReturnType<typeof accepted>>|null,hash:string,
  base:string|null,branch:string|null,expected:string|null){
  const repo=kind==='wordpress'?null:c.site.repository_full_name;
  const target=kind==='wordpress'?null:c.site.production_branch;
  try{
    await c.db.batch([
      c.db.prepare(`INSERT INTO site_releases(id,website_id,kind,state,document_id,revision_id,content_hash,path,domain,repository,
       target_branch,branch,base_sha,expected_html,previous_revision,created_by)
       VALUES(?,?,?,'preparing',?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(id,c.id,kind,doc?.doc.id??null,doc?.row.id??null,hash,doc?.doc.path??'/',c.site.canonical_domain,
          repo,target,branch,base,expected,doc?.doc.live_revision??null,c.user),
      event(c,'prepare',id,{kind,hash,base,branch,revision:doc?.row.id})]);
  }catch{fail(409,'A release is already active for this page or its approval changed.');}
}
export async function invalidate(c:SiteContext,r:Release,reason:string):Promise<never>{
  await c.db.batch([
    c.db.prepare(`UPDATE site_releases SET state='invalidated',error=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND website_id=?
      AND state IN ('preparing','opened','ready','approved')`).bind(reason,r.id,c.id),
    c.db.prepare('DELETE FROM release_views WHERE release_id=?').bind(r.id),event(c,'invalidate',r.id,{reason,sha:r.head_sha})]);
  fail(409,reason);
}
export function sameReview(c:SiteContext,r:Release,op:Confirm){
  owner(c,op.confirmDomain);
  const wp=wordPressInfo(r);
  if(wp&&wp.path!==r.path&&op.confirmPath!==wp.path)fail(409,'Confirm the exact WordPress permalink.');
  if(op.sha!==r.head_sha||op.digest!==r.artifact_digest||op.release!==r.id)fail(409,'This approval does not match the current build.');
}
export async function lock(c:SiteContext,r:Release,op:Confirm){
  sameReview(c,r,op);
  if(!canPublish(c.env))fail(403,'Publish from the production workspace only.');
  if(r.state!=='approved'||r.approved_sha!==op.sha||r.approved_digest!==op.digest||!r.approved_by||
     !r.approved_at||Date.parse(r.approved_at.replace(' ','T')+'Z')<Date.now()-86400000)fail(409,'A current owner approval of this exact build is required.');
  if(r.revision_id)await accepted(c,identity(r));
  const updated=await c.db.prepare(`UPDATE site_releases SET state='merging',requested_at=CURRENT_TIMESTAMP,requested_by=?,updated_at=CURRENT_TIMESTAMP
   WHERE id=? AND state='approved' AND website_id=? AND head_sha=? AND artifact_digest=? AND approved_by IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM site_releases WHERE website_id=? AND state IN ('merging','deploying')) RETURNING id`)
    .bind(c.user,r.id,c.id,op.sha,op.digest,c.id).first();
  if(!updated)fail(409,'Another request is in progress. Refresh releases.');
  await event(c,'publish.request',r.id,{sha:op.sha,digest:op.digest,approvedBy:r.approved_by}).run();
}
export async function finish(c:SiteContext,r:Release,commit:string){
  if(r.state==='live')return;
  if(!['merging','deploying'].includes(r.state)||!r.requested_by||!r.approved_by)fail(409,'This release is not pending verification.');
  const data=await snapshots(c.db,c.id,28,false);
  const baseline='release-'+r.id;
  const items=[
    c.db.prepare(`INSERT OR IGNORE INTO measurement_baselines(id,website_id,title,revision_id,period_days,before_json,due_on)
      VALUES(?,?,?,?,28,?,date('now','+31 days'))`)
      .bind(baseline,c.id,'Release '+(wordPressInfo(r)?.path??r.path)+' · '+commit.slice(0,10),r.revision_id,JSON.stringify(data)),
    c.db.prepare(`UPDATE site_releases SET state='live',published_at=CURRENT_TIMESTAMP,merge_sha=?,updated_at=CURRENT_TIMESTAMP,
       error=NULL,baseline_id=? WHERE id=? AND website_id=? AND state IN ('merging','deploying')`).bind(commit,baseline,r.id,c.id),
    event(c,'verify',r.id,{publishedBy:r.requested_by,commit,approved:r.approved_sha,baseline})];
  if(r.kind==='wordpress')items.push(c.db.prepare(`UPDATE wordpress_exports SET approved_by=?,published_by=?,published_at=CURRENT_TIMESTAMP
    WHERE revision_id=? AND content_hash=?`).bind(r.approved_by,r.requested_by,r.revision_id,r.artifact_digest));
  else items.push(c.db.prepare(`UPDATE site_inventory SET verified_sha=?,repository_verified_at=CURRENT_TIMESTAMP,
    deployment_verified_at=CURRENT_TIMESTAMP,adapter_verified_at=CURRENT_TIMESTAMP,deployed_version=NULL,checked_at=CURRENT_TIMESTAMP WHERE website_id=?`)
    .bind(commit,c.id));
  await c.db.batch(items);
}
export async function stillPreparing(c:SiteContext,id:string){
  if(!await c.db.prepare(`SELECT 1 FROM site_releases r JOIN operational_sites w ON w.id=r.website_id
    WHERE r.id=? AND r.website_id=? AND r.state='preparing'`).bind(id,c.id).first())fail(409,'The site or revision changed during preparation.');
}
export async function stopPreparation(c:SiteContext,id:string,reason:string){
  await c.db.batch([
    c.db.prepare("UPDATE site_releases SET state='failed',error=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND website_id=? AND state='preparing'")
      .bind(reason,id,c.id),event(c,'prepare.failed',id,{reason})]);
}
