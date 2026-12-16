import {parse} from 'parse5';
import {content as publicText} from './audit-site';
import {z} from 'zod';
import {resolveAssets,publicPath,type PageData} from '../shared/astro';
import {accepted,event,finish,identity,invalidate,lock,owner,reserve,stillPreparing,stopPreparation,
  type Reviewed,type Confirm,type Release} from './release-core';
import {assetName,document,getPage,mediaFolder,type Doc,type Asset} from './documents';
import {wp,wpPage,wpRights,type WPRecord} from './wordpress';
import {wpHash,wpMarkup,wpPreview,type WpOrigin} from './wordpress-editor';
import {connection} from './providers';
import {safeFrame} from './frame';
import {digest,fail,HttpError} from './policy';
import {inScope} from './public-site';
import type {SiteContext} from './sites';
import {revision} from './content';

type Kind='pages'|'posts';
type Fields={title:string;content:string;excerpt:string};
type FileInfo={id:number;source_url:string};
type Manifest={
  type:Kind;target:number;draft:number;original:boolean;slug:string;fields:string;
  preview:string;reason:string|null;path:string;files:Record<string,FileInfo>;account:number;
};
const external=z.object({id:z.number().int().positive()});
const attachment=external.extend({source_url:z.url({protocol:/^https$/})});
type WPConfig={account:number;media:boolean;canPublishPages:boolean;canPublishPosts:boolean};
const post=(data:object)=>({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
const asFields=(v:WPRecord):Fields=>({title:v.title.raw!,content:v.content!.raw!,excerpt:v.excerpt!.raw!});
const fieldHash=(v:Fields)=>digest(JSON.stringify([v.title,v.content,v.excerpt]));
const pathOK=(v:WPRecord,path:string)=>{
  const u=new URL(v.link);
  return u.pathname===path&&!u.search&&!u.hash;
};

async function rights(c:SiteContext,type:Kind,publish=false){
  owner(c);
  await wpRights(c,type,publish);
  const link=await connection<WPConfig>(c.db,c.id,'wordpress');
  if(c.site.platform!=='wordpress'||link?.state!=='connected'||!link.config.account)
    fail(409,'Reconnect this site to WordPress.');
  return link.config;
}
async function destination(c:SiteContext,doc:Doc,origin:WpOrigin){
  let target=origin.postId,path=doc.path;
  let hash=doc.source_hash;
  if(doc.live_revision){
    const latest=await c.db.prepare(`SELECT r.merge_sha,e.post_id,json_extract(r.manifest_json,'$.path') AS path FROM site_releases r JOIN wordpress_exports e ON r.revision_id=e.revision_id
      WHERE r.website_id=? AND r.document_id=? AND r.revision_id=? AND r.state='live' AND r.kind='wordpress'`)
      .bind(c.id,doc.id,doc.live_revision).first<{merge_sha:string;post_id:number;path:string|null}>();
    if(!latest)fail(409,'Review the latest live WordPress version first.');
    target=latest.post_id;hash=latest.merge_sha;path=latest.path??path;
  }
  if(!target){await getPage(c,doc.path,true);return null;}
  const current=await wpPage(c,origin.type,target);
  if(await wpHash(current)!==hash||current.status==='publish'&&!pathOK(current,path))
    fail(409,'This source changed in WordPress. Review its current version before exporting.');
  return {current,hash,path};
}

function verifiedFile(c:SiteContext,value:unknown){
  const file=attachment.parse(value);
  const url=new URL(file.source_url);
  if(!inScope(url,c.site.canonical_domain)||url.search||url.hash||!url.pathname.startsWith('/wp-content/uploads/'))
    fail(409,'WordPress returned an external or unsupported attachment URL.');
  return file;
}
async function getFile(c:SiteContext,id:number){
  return verifiedFile(c,await wp(c,'media/'+id+'?context=edit&_fields=id,source_url'));
}
async function stageFile(c:SiteContext,releaseId:string,file:Asset){
  const previous=await c.db.prepare(`SELECT attachment_id,source_url FROM wordpress_media
    WHERE website_id=? AND domain=? AND content_sha256=?`).bind(c.id,c.site.canonical_domain,file.content_sha256)
    .first<{attachment_id:number;source_url:string}>();
  if(previous){
    const value=await getFile(c,previous.attachment_id);
    if(value.id!==previous.attachment_id||value.source_url!==previous.source_url)fail(409,'A previously shared WordPress file has moved.');
    return value;
  }
  const bytes=await (await c.env.MEDIA?.get(file.r2_key))?.arrayBuffer();
  if(!bytes||bytes.byteLength!==file.bytes||await digest(new Uint8Array(bytes))!==file.content_sha256)
    fail(409,'Media verification failed. Recheck this asset in the library.');
  await stillPreparing(c,releaseId);
  const uploaded=verifiedFile(c,await wp(c,'media?_fields=id,source_url',{method:'POST',body:bytes,
    headers:{'content-type':file.mime_type,'content-disposition':'attachment; filename="studio-'+assetName(file)+'"'}}));
  await c.db.batch([c.db.prepare(`INSERT OR IGNORE INTO wordpress_media(website_id,domain,content_sha256,attachment_id,source_url,created_by)
    VALUES(?,?,?,?,?,?)`).bind(c.id,c.site.canonical_domain,file.content_sha256,uploaded.id,uploaded.source_url,c.user),
    event(c,'wordpress.attachment',releaseId,{id:uploaded.id,hash:file.content_sha256})]);
  return uploaded;
}

function payload(doc:Doc,page:PageData,files:Record<string,FileInfo>):Fields{
  const origin=JSON.parse(doc.origin_data) as WpOrigin;
  const original=JSON.parse(doc.original) as PageData;
  const expanded=resolveAssets(page,id=>files[id].source_url);
  return {title:page.title,content:wpMarkup(doc.template,expanded),
    excerpt:original.description===page.description&&typeof origin.excerpt==='string'?origin.excerpt:page.description};
}
// Draft links are often /?p=123. Use the permalink sample instead of guessing
// that a site's active post format matches the requested path.
function permalink(c:SiteContext,draft:WPRecord,slug:string){
  if(!draft.permalink_template||draft.slug!==slug)return null;
  const link=draft.permalink_template.replace(/%(?:postname|pagename)%/g,slug);
  try{
    const u=new URL(link);
    return inScope(u,c.site.canonical_domain)&&!u.search&&!u.hash&&publicPath.safeParse(u.pathname).success&&u.pathname.endsWith('/'+slug+'/')?u.pathname:null;
  }catch{return null;}
}
function artifact(r:{domain:string;path:string;content_hash:string;base_sha:string|null},m:Manifest,head:string,htmlHash:string){
  return digest(JSON.stringify([r.domain,r.path,r.content_hash,r.base_sha,m,head,htmlHash]));
}
export async function stageWordPress(c:SiteContext,op:Reviewed&{confirmDomain:string;publicMedia:boolean}){
  owner(c,op.confirmDomain);
  const result=await accepted(c,op);
  const {doc,row,page,media}=result;
  if(doc.adapter!=='wordpress')fail(409,'Use the verified repository adapter for this website.');
  const origin=JSON.parse(doc.origin_data) as WpOrigin,type=origin.type;
  const config=await rights(c,type);
  if(media.size&&(!op.publicMedia||!config.media))fail(403,'Public media sharing and WordPress upload permission are required.');
  if(media.size>10||[...media.values()].reduce((sum,a)=>sum+a.bytes,0)>14*1024*1024)
    fail(413,'Share up to 10 files and 14 MiB per WordPress revision.');
  const original=await destination(c,doc,origin);
  const id=crypto.randomUUID(),base=original?.hash??null;
  await reserve(c,'wordpress',id,result,op.hash,base,null,null);
  try{
    const files:Record<string,FileInfo>={};
    for(const asset of media.values())files[asset.id]=await stageFile(c,id,asset);
    const fields=payload(doc,page,files);
    if(!fields.content.trim())fail(409,'Add some page content before sending a draft.');
    const slug=original?'studio-review-'+id:doc.path.split('/').at(-2)!;
    await stillPreparing(c,id);
    const copy=external.parse(await wp(c,type+'?_fields=id',post({...fields,slug,status:'draft'})));
    await event(c,'wordpress.draft',id,{draft:copy.id,type}).run();
    const draft=await wpPage(c,type,copy.id);
    if(draft.status!=='draft'||copy.id===original?.current.id||await fieldHash(asFields(draft))!==await fieldHash(fields))
      fail(409,'WordPress changed the draft. Inspect it in the native editor before retrying.');
    const preview=new URL('/?'+(type==='pages'?'page_id':'p')+'='+draft.id+'&preview=true',draft.link).href;
    const candidate=permalink(c,draft,slug);
    // A new post can use a site's actual post-name or dated permalink.
    // Existing pages and ordinary new pages never change their selected URL.
    const path=original?.path??(type==='posts'&&candidate?candidate:doc.path);
    if(path!==doc.path&&!original){
      if(await c.db.prepare('SELECT 1 FROM site_documents WHERE website_id=? AND path=?').bind(c.id,path).first())
        fail(409,'This WordPress permalink is already being edited in Studio.');
      await getPage(c,path,true);
    }
    const reason=original?(original.current.status==='draft'?'Imported WordPress drafts remain private. Use the native editor to set a final permalink.':null):
      candidate===path?null:'The WordPress permalink does not match this route. Publish in the native editor or choose a matching path.';
    const m:Manifest={type,draft:draft.id,target:original?.current.id??draft.id,original:!!original,slug,fields:await fieldHash(fields),
      preview,reason,files,path,account:config.account};
    const html=safeFrame(wpPreview(page,draft.content?.rendered||fields.content),c.site.canonical_domain,c.url.origin,mediaFolder(c));
    if(new TextEncoder().encode(html).length>650000)fail(413,'Use the native editor to review this large page.');
    const head=await wpHash(draft),htmlHash=await digest(html);
    const checksum=await artifact({domain:c.site.canonical_domain,path:doc.path,content_hash:op.hash,base_sha:base},m,head,htmlHash);
    const checks=['Draft source verified','Original version checked',...(media.size?['Media shared with WordPress']:[])]
      .map(name=>({name,status:'success',source:'WordPress REST API'}));
    await stillPreparing(c,id);
    await c.db.batch([
      c.db.prepare(`UPDATE site_releases SET state='ready',head_sha=?,artifact_digest=?,html_hash=?,expected_html=?,
        manifest_json=?,checks_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND website_id=? AND state='preparing'`)
        .bind(head,checksum,htmlHash,html,JSON.stringify(m),JSON.stringify(checks),id,c.id),
      c.db.prepare(`INSERT INTO wordpress_exports(revision_id,post_id,post_type,content_hash,preview_url,source_backup,approved_by)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT(revision_id) DO UPDATE SET post_id=excluded.post_id,post_type=excluded.post_type,
          content_hash=excluded.content_hash,preview_url=excluded.preview_url,source_backup=excluded.source_backup,
          approved_by=excluded.approved_by,created_at=CURRENT_TIMESTAMP WHERE published_at IS NULL`)
        .bind(row.id,m.target,type,checksum,preview,original?JSON.stringify(original.current):null,c.user),
      event(c,'wordpress.stage',id,{draft:draft.id,target:m.target,head,checksum,files:media.size})]);
    return id;
  }catch(e){
    await stopPreparation(c,id,e instanceof HttpError?e.message:'Draft export interrupted. Inspect WordPress before trying again.');
    throw e;
  }
}

export async function previewWP(r:Release){
  const m=JSON.parse(r.manifest_json) as Manifest;
  if(r.kind!=='wordpress'||!r.head_sha||!r.expected_html||!r.html_hash||await digest(r.expected_html)!==r.html_hash||
      await artifact(r,m,r.head_sha,r.html_hash)!==r.artifact_digest)fail(409,'The WordPress draft snapshot has changed.');
  return r.expected_html;
}

// Compare authenticated raw fields, not rendered HTML that can include
// timestamps, filters, cookies, or other dynamic theme output.
export async function checkWP(c:SiteContext,r:Release,publishing=false){
  if(!['ready','approved'].includes(r.state))fail(409,'This WordPress review is no longer active.');
  await previewWP(r);
  const m=JSON.parse(r.manifest_json) as Manifest;
  if(m.reason)fail(409,m.reason);
  const config=await rights(c,m.type,publishing);
  const {doc,page}=await accepted(c,identity(r));
  const draft=await wpPage(c,m.type,m.draft);
  if(draft.status!=='draft'||config.account!==m.account||await wpHash(draft)!==r.head_sha||
    await fieldHash(asFields(draft))!==m.fields||await fieldHash(payload(doc,page,m.files))!==m.fields)
    return invalidate(c,r,'The draft, account or its files changed in WordPress. Prepare a new draft.');
  for(const file of Object.values(m.files)){
    const remote=await getFile(c,file.id);
    if(file.id!==remote.id||file.source_url!==remote.source_url)return invalidate(c,r,'WordPress attachments changed.');
  }
  if(m.original){
    const source=await wpPage(c,m.type,m.target);
    if(source.status!=='publish'||!pathOK(source,m.path??r.path)||await wpHash(source)!==r.base_sha)
      return invalidate(c,r,'The live WordPress version changed. Compare its current source before editing.');
  }else{
    if(m.target!==m.draft||permalink(c,draft,m.slug)!==(m.path??r.path))return invalidate(c,r,'WordPress changed the permalink.');
    try{await getPage(c,m.path??r.path,true);}catch{return invalidate(c,r,'The new route is no longer available. Review the permalink.');}
  }
  return {manifest:m,fields:asFields(draft)};
}
export async function publishWP(c:SiteContext,r:Release,op:Confirm){
  const {manifest:m,fields}=await checkWP(c,r,true);
  await lock(c,r,op);
  // WordPress REST has no reliable compare-and-swap. Never retry a POST
  // automatically, including when the HTTP response may have been lost.
  try{
    const updated=external.parse(await wp(c,m.type+'/'+m.target+'?_fields=id',post({...fields,status:'publish'})));
    if(updated.id!==m.target)fail(409,'Unexpected WordPress response');
    await c.db.batch([
      c.db.prepare(`UPDATE site_releases SET state='deploying',updated_at=CURRENT_TIMESTAMP
          WHERE id=? AND website_id=? AND state='merging'`).bind(r.id,c.id),
      event(c,'wordpress.submit',r.id,{target:m.target,sha:r.head_sha})]);
  }catch{
    const message='WordPress publication is unconfirmed. Verify the live version before any further changes.';
    await c.db.batch([c.db.prepare("UPDATE site_releases SET error=? WHERE id=? AND website_id=? AND state='merging'")
      .bind(message,r.id,c.id),event(c,'wordpress.uncertain',r.id,{target:m.target})]);
    fail(502,message);
  }
}
function normalized(value:string){
  return value.normalize('NFKC').toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]/gu,'');
}
export async function verifyWP(c:SiteContext,r:Release){
  owner(c);
  if(!['merging','deploying'].includes(r.state)||!r.requested_by||r.approved_sha!==r.head_sha||r.approved_digest!==r.artifact_digest)
    fail(409,'Request publication before verifying this draft.');
  await previewWP(r);
  const m=JSON.parse(r.manifest_json) as Manifest;
  const current=await wpPage(c,m.type,m.target);
  if(current.status!=='publish'||!pathOK(current,m.path??r.path)||await fieldHash(asFields(current))!==m.fields)
    fail(409,'The public WordPress post or permalink does not match this release. Review it in WordPress.');
  const doc=await document(c,r.document_id!);
  const row=await revision(c,doc,r.revision_id!);
  const page=JSON.parse(row.page_json) as PageData;
  const html=await getPage(c,m.path??r.path);
  const visible=normalized(publicText(parse(html)));
  const samples=[page.title,page.intro,...page.sections.flatMap(s=>[s.heading,s.body])].map(normalized).filter(Boolean);
  if(!samples.length||samples.some(value=>!visible.includes(value)))fail(409,'Waiting for the reviewed text on the public page. Check the theme or cache.');
  await finish(c,r,await wpHash(current));
}
