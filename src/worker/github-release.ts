import {z} from 'zod';
import {readPage,renderPage,resolveAssets} from '../shared/astro';
import type {BuildCheck} from '../shared/releases';
import {assetName,renderer} from './documents';
import {accepted,event,finish,identity,invalidate,lock,mapped,owner,release,reserve,sameReview,
  type Confirm,type Release,type Reviewed} from './release-core';
import {archiveFromGitHub,buildKey,buildMarker,unpack} from './build-package';
import {installation} from './github-app';
import {digest,fail,HttpError} from './policy';
import {publicGet,boundedText} from './public-site';
import type {SiteContext} from './sites';

type Client=Awaited<ReturnType<typeof installation>>;
const sha=z.string().regex(/^[a-f0-9]{40}$/);
type GitObject={sha:string};
type Commit=GitObject&{tree:GitObject;parents:GitObject[]};
type Pull={number:number;state:string;draft:boolean;merged:boolean;mergeable_state:string;merge_commit_sha:string|null;
  base:{sha:string;ref:string;repo:{full_name:string}};head:{sha:string;ref:string;repo:{full_name:string}}};
type Checks={total_count:number;check_runs:{name:string;status:string;conclusion:string|null;head_sha:string;app:{slug:string};check_suite:{id:number}}[]};
type Status={total_count:number;statuses:{context:string;state:string}[]};
type Run={id:number;head_sha:string;head_branch:string;path:string;event:string;conclusion:string;status:string;check_suite_id:number;pull_requests:{number:number}[]};
type Artifact={id:number;digest:string;name:string;size_in_bytes:number;expired:boolean;workflow_run:{id:number;head_sha:string}};
type TreeEntry={path:string;mode:'100644';type:'blob';sha?:string;content?:string};
// A bootstrap is a reviewed code change. Content operations cannot create,
// replace or select an arbitrary adapter, branch, workflow or renderer.
export const adapterReview={number:2,branch:'codex/studio-astro-adapter',
  base:'5d491f31c43ab1e085bdba280080cdfe6de63a38',head:'32783041cd5dcbd33fce8e5c285ba184e62340f1',
  tree:'82a949d66a3d505e6e1b96230181f1ed182564b1'};
export const buildContract={
  'scripts/astro.ts':renderer,
  'scripts/apply-studio.mjs':'3fd9e4cb018a779e4307dc2d56ee1d359d09fcc4dfad20ed01a7a7ed89c6fd4d',
  '.github/workflows/studio.yml':'89614fbdc90575979f82e586e920bac60401d0d959249a32a470cb8373c1caad'
};
const mb=1024*1024;
export function encoded(bytes:Uint8Array){
  let data='';
  for(let start=0;start<bytes.length;start+=24576)data+=btoa(String.fromCharCode(...bytes.subarray(start,start+24576)));
  return data;
}
async function branchHead(api:Client,branch:string){
  const row=await api.request<{ref:string;object:GitObject}>('/git/ref/heads/'+branch);
  if(row.ref!=='refs/heads/'+branch)fail(409,'Unexpected release branch.');
  return sha.parse(row.object.sha);
}
async function fileAt(api:Client,path:string,commit:string) {
  const data=await api.request<{content:string;encoding:string;type:string;path:string;size:number}>('/contents/'+path+'?ref='+commit);
  if(data.type!=='file'||data.path!==path||data.encoding!=='base64'||data.size>300000)fail(409,'Verify the repository file '+path);
  const bytes=Uint8Array.from(atob(data.content.replace(/\s/g,'')),v=>v.charCodeAt(0));
  if(bytes.length!==data.size)fail(409,'Incomplete repository file.');
  return bytes;
}
async function contract(c:SiteContext,api:Client,commit:string){
  const info=JSON.parse(new TextDecoder().decode(await fileAt(api,'webxni.site.json',commit)));
  const site=c.site;
  if(info.version!==1||info.businessId!==c.b||info.websiteId!==c.id||info.canonicalDomain!==site.canonical_domain||
    info.adapter!==site.adapter||info.repository?.fullName!==api.repo||info.repository?.productionBranch!==site.production_branch||
    info.cloudflare?.type!=='workers'||info.cloudflare?.project!==site.cloudflare_project)
    fail(409,'The site manifest does not match the approved business, host, repository, branch and Cloudflare project.');
  await Promise.all(Object.entries(buildContract).map(async([path,hash])=>{
    if(await digest(await fileAt(api,path,commit))!==hash)fail(409,'Review and register the changed build code in '+path+' before preparing content.');
  }));
}
async function liveMarker(c:SiteContext,commit:string){
  const host=c.site.canonical_domain;
  const {response,redirects}=await publicGet(c.env.SITE_FETCH??fetch,new URL('https://'+host+'/studio-build.json'),host,'application/json');
  if(!response.ok||redirects.length)fail(409,'The live build marker is missing. Verify the adapter deployment first.');
  const marker=buildMarker.parse(JSON.parse(await boundedText(response,250_000)));
  if(marker.site!==c.id||marker.domain!==host||marker.adapter!==c.site.adapter||marker.renderer!==renderer||marker.commit!==commit)
    fail(409,'The live Worker does not match the expected repository commit. Recheck deployment.');
  return marker;
}
export async function target(c:SiteContext,write:boolean) {
  owner(c);
  if(!await mapped(c))fail(409,'The domain, adapter, branch, repository and Cloudflare deployment must all be verified.');
  return installation(c,write);
}
async function verifyBase(c:SiteContext,api:Client){
  const branch=c.site.production_branch;
  const repo=await api.request<{default_branch:string;archived:boolean;full_name:string}>('/');
  if(repo.full_name!==api.repo||repo.archived||repo.default_branch!==branch)fail(409,'The repository target changed.');
  const base=await branchHead(api,branch);
  const commit=await api.request<Commit>('/git/commits/'+base);
  if(commit.sha!==base)fail(409,'The base commit changed.');
  const marker=await liveMarker(c,base);
  await contract(c,api,base);
  return {base,tree:sha.parse(commit.tree.sha),marker};
}
export async function verifyTarget(c:SiteContext){
  const api=await target(c,false);
  const {base}=await verifyBase(c,api);
  await c.db.batch([c.db.prepare(`UPDATE site_inventory SET adapter_verified_at=CURRENT_TIMESTAMP,
    repository_verified_at=CURRENT_TIMESTAMP,deployment_verified_at=CURRENT_TIMESTAMP,
    deployed_version=CASE WHEN verified_sha=? THEN deployed_version ELSE NULL END,verified_sha=?,checked_at=CURRENT_TIMESTAMP WHERE website_id=?`)
    .bind(base,base,c.id),event(c,'mapping',c.id,{base,installation:api.installId})]);
}
async function stillPreparing(c:SiteContext,id:string){
  if(!await c.db.prepare(`SELECT 1 FROM site_releases r JOIN operational_sites w ON w.id=r.website_id
    WHERE r.id=? AND r.website_id=? AND r.state='preparing'`).bind(id,c.id).first())fail(409,'The site or revision changed during preparation.');
}
export async function stopPreparation(c:SiteContext,id:string,reason:string){
  await c.db.batch([
    c.db.prepare("UPDATE site_releases SET state='failed',error=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND website_id=? AND state='preparing'")
      .bind(reason,id,c.id),event(c,'prepare.failed',id,{reason})]);
}
export async function createPR(c:SiteContext,op:Reviewed&{confirmDomain:string}){
  owner(c,op.confirmDomain);
  const result=await accepted(c,op);
  const {doc,row,page,media}=result;
  if(doc.adapter!=='astro')fail(409,'Use the connected WordPress draft workflow.');
  if(media.size>12||[...media.values()].reduce((s,a)=>s+a.bytes,0)>14*mb)fail(413,'This adapter supports 12 files and 14 MiB of new media per change. Reduce the files or review a video hosting integration.');
  const api=await target(c,true);
  const {base,tree,marker}=await verifyBase(c,api);
  const live=marker.pages[doc.path];
  if((live?.revisionId??null)!==doc.live_revision)
    fail(409,'The published page has changed outside this release history. Review its latest source.');
  const resolved=resolveAssets(page,id=>'/studio-media/'+assetName(media.get(id)!));
  const predicted=renderPage(doc.template,resolved,c.site.canonical_domain);
  const expected=await digest(JSON.stringify(readPage(predicted,page.path)));
  const id=crypto.randomUUID(),branch='studio/content-'+id;
  await reserve(c,'content',id,result,op.hash,base,branch,expected);
  try{
    const changes:TreeEntry[]=[{path:'studio/pages/'+await digest(doc.path)+'.json',mode:'100644',type:'blob',
      content:JSON.stringify({revisionId:row.id,templateHash:doc.template_hash,page:resolved},null,2)+'\n'}];
    for(const file of media.values()){
      await stillPreparing(c,id);
      const bytes=new Uint8Array(await (await c.env.MEDIA?.get(file.r2_key))?.arrayBuffer()??new ArrayBuffer(0));
      if(bytes.length!==file.bytes||await digest(bytes)!==file.content_sha256)fail(409,'A media file has changed. Reopen the editor.');
      const blob=await api.request<GitObject>('/git/blobs','POST',{content:encoded(bytes),encoding:'base64'});
      changes.push({path:'public/studio-media/'+assetName(file),mode:'100644',type:'blob',sha:sha.parse(blob.sha)});
    }
    const updated=await api.request<GitObject>('/git/trees','POST',{base_tree:tree,tree:changes});
    const treeSha=sha.parse(updated.sha);
    const message='Studio content update · '+doc.path;
    const head=await api.request<Commit>('/git/commits','POST',{message,tree:treeSha,parents:[base]});
    if(head.parents?.length!==1||head.parents[0].sha!==base||head.tree.sha!==treeSha)fail(409,'Unexpected commit ancestry.');
    const commit=sha.parse(head.sha);
    await c.db.prepare("UPDATE site_releases SET head_sha=?,tree_sha=? WHERE id=? AND state='preparing'").bind(commit,treeSha,id).run();
    if(await branchHead(api,c.site.production_branch)!==base)fail(409,'The base moved during preparation.');
    await stillPreparing(c,id);
    await api.request('/git/refs','POST',{ref:'refs/heads/'+branch,sha:commit});
    const pull=await api.request<Pull>('/pulls','POST',{title:message,head:branch,base:c.site.production_branch,
      body:'Prepared by WebXNI Studio. Review the compiled page and the exact checks before merging.\n\n'+
        'Revision `'+row.id+'`\n\nContent SHA-256 `'+op.hash+'`\n\nBase `'+base+'`'});
    if(pull.head?.sha!==commit||pull.base?.sha!==base||pull.head.repo.full_name!==api.repo||pull.base.repo.full_name!==api.repo)
      fail(409,'The pull request target changed. Review it in GitHub.');
    await c.db.batch([c.db.prepare("UPDATE site_releases SET pr_number=?,state='opened',updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='preparing'")
      .bind(pull.number,id),event(c,'pull',id,{base,sha:commit,pr:pull.number})]);
    return id;
  }catch(e){
    await stopPreparation(c,id,e instanceof HttpError?e.message:'Preparation stopped. Check the recorded branch in GitHub before retrying.');
    throw e;
  }
}

function matches(pull:Pull,r:Release,merged=false){
  return pull.number===r.pr_number&&pull.head?.sha===r.head_sha&&pull.head?.ref===r.branch&&pull.head.repo?.full_name===r.repository
    &&(merged||pull.base.sha===r.base_sha)&&pull.base?.ref===r.target_branch&&pull.base.repo?.full_name===r.repository;
}
export async function bindAdapterReview(c:SiteContext){
  const api=await target(c,false);
  const {number,branch,base,head,tree}=adapterReview;
  const pull=await api.request<Pull>('/pulls/'+number);
  if(!matches(pull,{pr_number:number,branch,base_sha:base,head_sha:head,repository:api.repo,target_branch:c.site.production_branch} as Release)||
    pull.state!=='open'||await branchHead(api,c.site.production_branch)!==base)
    fail(409,'The adapter pull request has changed or is closed. Review the new adapter separately.');
  await contract(c,api,head);
  const id=crypto.randomUUID();
  await reserve(c,'adapter',id,null,await digest(head),base,branch,null);
  await c.db.batch([c.db.prepare("UPDATE site_releases SET state='opened',head_sha=?,tree_sha=?,pr_number=? WHERE id=? AND state='preparing'")
    .bind(head,tree,number,id),event(c,'adapter',id,{base,head,number})]);
  return id;
}
export async function checkPR(c:SiteContext,r:Release,api:Client,forApproval=false){
  if(!['opened','ready','approved'].includes(r.state)||!r.head_sha||!r.pr_number||!r.base_sha||!r.target_branch)
    fail(409,'A current pull request is required.');
  if(r.kind==='adapter'&&(r.pr_number!==adapterReview.number||r.head_sha!==adapterReview.head||r.base_sha!==adapterReview.base||r.tree_sha!==adapterReview.tree))
    return invalidate(c,r,'The adapter has changed. Request a new review.');
  if(r.revision_id)await accepted(c,identity(r));
  const head=r.head_sha;
  const pull=await api.request<Pull>('/pulls/'+r.pr_number);
  if(!matches(pull,r)||pull.state!=='open'||pull.merged||await branchHead(api,r.target_branch)!==r.base_sha)
    return invalidate(c,r,'The pull request, base or reviewed commit has changed. This review is invalid.');
  const commit=await api.request<Commit>('/git/commits/'+head);
  if(commit.sha!==head||commit.tree.sha!==r.tree_sha||r.kind==='content'&&(commit.parents.length!==1||commit.parents[0].sha!==r.base_sha))
    return invalidate(c,r,'Unexpected commit ancestry or tree. Review the source again.');
  if(forApproval){
    if(pull.draft)fail(409,'Mark this pull request ready for review in GitHub before owner approval.');
    if(pull.mergeable_state!=='clean')fail(409,'Review branch protections, pending reviews and checks in GitHub.');
    if(r.kind==='content')await liveMarker(c,r.base_sha);
    await contract(c,api,r.kind==='adapter'?head:r.base_sha);
  }
  const [runs,checks,status]=await Promise.all([
    api.request<{workflow_runs:Run[]}>('/actions/workflows/studio.yml/runs?event=pull_request&head_sha='+head+'&per_page=10'),
    api.request<Checks>('/commits/'+head+'/check-runs?filter=latest&per_page=100'),
    api.request<Status>('/commits/'+head+'/status?per_page=100'),
  ]);
  const test=runs.workflow_runs.find(x=>x.head_sha===head&&x.head_branch===r.branch&&x.event==='pull_request'&&
    x.path==='.github/workflows/studio.yml'&&x.pull_requests.some(v=>v.number===r.pr_number));
  const facts:BuildCheck[]=[
    ...checks.check_runs.map(x=>({name:x.name,status:x.conclusion??x.status,source:x.app.slug})),
    ...status.statuses.map(x=>({name:x.context,status:x.state,source:'Commit status'}))];
  const ok=test&&test.conclusion==='success'&&test.status==='completed'&&
    checks.total_count<=100&&status.total_count<=100&&
    checks.check_runs.every(x=>x.head_sha===head&&x.status==='completed'&&['success','neutral','skipped'].includes(x.conclusion??''))&&
    status.statuses.every(x=>x.state==='success')&&
    checks.check_runs.some(x=>x.app.slug==='github-actions'&&x.check_suite.id===test.check_suite_id&&x.name==='Test and build the reviewed commit'&&x.conclusion==='success')&&
    checks.check_runs.some(x=>x.app.slug==='cloudflare-workers-and-pages'&&x.name==='Workers Builds: '+c.site.cloudflare_project&&x.conclusion==='success');
  const note=ok?null:'Waiting for successful Studio validation and Cloudflare checks. Open the pull request for details.';
  await c.db.prepare(`UPDATE site_releases SET checks_json=?,error=?,updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND website_id=? AND state IN ('opened','ready','approved')`).bind(JSON.stringify(facts),note,r.id,c.id).run();
  if(!test||!ok){
    if(r.state==='approved')return invalidate(c,r,'A check changed after approval. A new review is required.');
    fail(409,note!);
  }
  const result=await api.request<{artifacts:Artifact[]}>('/actions/runs/'+test.id+'/artifacts?name=studio-build-'+head+'&per_page=10');
  const files=result.artifacts.filter(v=>v.name==='studio-build-'+head&&v.workflow_run?.id===test.id&&v.workflow_run.head_sha===head&&!v.expired);
  if(files.length!==1||!/^sha256:[a-f0-9]{64}$/.test(files[0].digest))fail(409,'A single current build with a SHA-256 digest is required. Check Actions or rerun the job.');
  const file=files[0],hash=file.digest.slice(7);
  if(r.artifact_digest&&(file.id!==r.artifact_id||r.run_id!==test.id||hash!==r.artifact_digest)){
    if(r.state==='approved'||forApproval)return invalidate(c,r,'The build was replaced. Review the new artifact before approving.');
    await c.db.prepare('DELETE FROM release_views WHERE release_id=?').bind(r.id).run();
  }
  return {file,hash,test,head};
}
export async function loadBuild(c:SiteContext,r:Release){
  const api=await target(c,false);
  const {file,hash,test,head}=await checkPR(c,r,api);
  if(r.state==='approved')return;
  if(!c.env.MEDIA)fail(503,'Private build storage unavailable.');
  const bytes=await archiveFromGitHub(c,api.url+'/actions/artifacts/'+file.id+'/zip',api.auth,file.size_in_bytes);
  const template=r.document_id?await c.db.prepare('SELECT template_hash FROM site_documents WHERE id=? AND website_id=?')
    .bind(r.document_id,c.id).first<string>('template_hash'):null;
  let stored;
  try{
    stored=await unpack(bytes,{site:c.id,domain:r.domain,path:r.path,head,digest:hash,editorHash:r.expected_html,
      revision:r.revision_id,templateHash:template??undefined});
  }catch(e){
    if(e instanceof HttpError)throw e;
    fail(409,'Unable to validate the compiled site or build marker.');
  }
  await c.env.MEDIA.put(buildKey(c.id,r.id,hash),stored.bundle,{httpMetadata:{contentType:'application/octet-stream'}});
  await c.db.batch([
    c.db.prepare(`UPDATE site_releases SET state='ready',manifest_json=?,run_id=?,artifact_id=?,artifact_digest=?,html_hash=?,
      updated_at=CURRENT_TIMESTAMP,error=NULL WHERE id=? AND website_id=? AND head_sha=? AND state IN ('opened','ready')`)
      .bind(JSON.stringify(stored.manifest),test.id,file.id,hash,stored.htmlHash,r.id,c.id,head),
    event(c,'build',r.id,{head,run:test.id,artifact:file.id,digest:hash,html:stored.htmlHash})]);
}

export async function mergePR(c:SiteContext,r:Release,op:Confirm){
  sameReview(c,r,op);
  if(r.state!=='approved')fail(409,'Approve this build first.');
  const api=await target(c,true);
  await checkPR(c,r,api,true);
  await lock(c,r,op);
  let result;
  try{
    result=await api.request<{sha:string;merged:boolean}>('/pulls/'+r.pr_number+'/merge','PUT',{
      sha:op.sha,merge_method:'squash',commit_title:(r.kind==='adapter'?'Enable reviewed Studio adapter':'Publish reviewed page '+r.path)+' (#'+r.pr_number+')'});
  }catch{
    // Response loss must never trigger a second merge. Reconcile against the
    // exact GitHub pull request before changing the publication lock.
    fail(502,'The merge response could not be confirmed. Check GitHub and use Verify deployment.');
  }
  if(!result.merged){
    await failMerge(c,r,'GitHub declined this merge. Check repository rules and prepare a fresh review.');
    fail(409,'GitHub declined this merge.');
  }
  const merge=sha.parse(result.sha);
  await markDeploying(c,r,merge);
}
async function markDeploying(c:SiteContext,r:Release,merge:string){
  await c.db.batch([c.db.prepare(`UPDATE site_releases SET state='deploying',merge_sha=?,error=NULL,updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND website_id=? AND state='merging'`).bind(merge,r.id,c.id),
    event(c,'merge',r.id,{sha:r.head_sha,merge})]);
}
export async function failMerge(c:SiteContext,r:Release,reason:string){
  await c.db.batch([c.db.prepare(`UPDATE site_releases SET state='failed',error=?,updated_at=CURRENT_TIMESTAMP
     WHERE id=? AND website_id=? AND state='merging'`).bind(reason,r.id,c.id),event(c,'merge.failed',r.id,{reason})]);
}
export async function verifyDeployment(c:SiteContext,r:Release){
  if(!['merging','deploying'].includes(r.state)||!r.pr_number||!r.target_branch)fail(409,'Submit this approved release first.');
  const api=await target(c,false);
  const pull=await api.request<Pull>('/pulls/'+r.pr_number);
  if(!pull.merged||!pull.merge_commit_sha){
    if(r.state==='merging'&&pull.state==='closed')await failMerge(c,r,'Pull request closed without merging.');
    fail(409,'GitHub has not confirmed this merge. Check the pull request before retrying.');
  }
  if(!matches(pull,r,true)||r.merge_sha&&pull.merge_commit_sha!==r.merge_sha)fail(409,'Unexpected merge commit. Inspect the deployment before proceeding.');
  const merge=sha.parse(pull.merge_commit_sha);
  if(r.state==='merging'){
    await markDeploying(c,r,merge);r=await release(c,r.id);
  }
  const change=await api.request<Commit>('/git/commits/'+merge);
  if(change.tree.sha!==r.tree_sha||change.parents[0]?.sha!==r.base_sha||await branchHead(api,c.site.production_branch)!==merge)
    fail(409,'The deployed tree or base changed. Do not mark this release live.');
  const marker=await liveMarker(c,merge);
  const page=marker.pages[r.path];
  if(r.revision_id&&(page?.revisionId!==r.revision_id||page.hash!==r.html_hash))fail(409,'The live marker does not match the approved revision.');
  const {response,redirects}=await publicGet(c.env.SITE_FETCH??fetch,new URL('https://'+r.domain+r.path),r.domain,'text/html');
  if(!response.ok||redirects.length||await digest(await boundedText(response,1_500_000))!==r.html_hash)
    fail(409,'The public page differs from the checked build or is still deploying. Check Cloudflare before confirming.');
  await finish(c,r,merge);
}
