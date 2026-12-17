import {z} from 'zod';
import {allowedButton,builderHash,builderId,builderImage,builderLibrary,builderPlan,builderSource,builderUrl,builderWidget,equivalent,validEdit,
  type BuilderImage,type BuilderPlan,type BuilderReview,type BuilderSource,type Widget} from '../shared/elementor';
import {audit,canPublish,digest,fail,HttpError,rate,readBody,requireAccess,respond} from './policy';
import {connection} from './providers';
import {findSite,network,type SiteContext} from './sites';
import {inScope} from './public-site';
import {signatureMatches} from './media';
import {builderRequest,wpRights} from './wordpress';

const target=z.object({id:z.uuidv4(),digest:builderHash});
const operation=z.discriminatedUnion('action',[
  z.object({action:z.literal('propose'),page:builderId,source:builderHash,reason:z.string().trim().min(3).max(400),
    edits:z.array(builderWidget).min(1).max(10)}).strict(),
  target.extend({action:z.literal('dismiss')}).strict(),
  target.extend({action:z.literal('create'),confirm:z.literal('separate-unpublished-draft')}).strict(),
  target.extend({action:z.literal('verify')}).strict()
]);
const receipt=z.object({key:z.uuidv4(),page:builderId,source:builderHash,account:builderId,origin:builderUrl,
  draft:builderId,status:z.literal('draft'),proof:builderHash,preview:builderUrl,edits:z.array(builderWidget).min(1).max(10)}).strict();
type Row=Omit<BuilderReview,'plan'>&{json:string;proof:string|null;account:number;page:number};
const select=`SELECT id,editor_account account,page_id page,digest,plan_json json,state,created_at createdAt,decided_at decidedAt,
  checked_at checkedAt,draft_id draftId,draft_digest proof,preview FROM elementor_reviews WHERE website_id=? AND business_id=? AND domain=?`;
const identity=(c:SiteContext)=>[c.id,c.b,c.site.canonical_domain];
const checksum=(c:SiteContext,id:string,json:string)=>digest(JSON.stringify([...identity(c),id,json]));
const distinct=(items:Widget[])=>new Set(items.map(v=>v.id)).size===items.length;
const originOK=(c:SiteContext,s:string)=>{
  const u=new URL(s);
  return s===u.origin && inScope(u,c.site.canonical_domain);
};
const safePage=(s:string,origin:string)=>{
  const u=new URL(s);
  return u.origin===origin&&!u.username&&!u.password&&!u.hash&&!u.search&&/^\/(?!wp-|api\b|admin\b)[a-zA-Z0-9_/-]*$/i.test(u.pathname);
};
function validateImage(image:BuilderImage,origin:string){
  const u=new URL(image.url);
  if(u.origin!==origin||u.username||u.password||u.hash||u.search||!/^\/wp-content\/uploads\/[a-zA-Z0-9_./-]+\.(?:jpe?g|webp|png|avif|gif)$/i.test(u.pathname))
    fail(409,'Select an image from this WordPress media library.');
}
function checkWidget(w:Widget,origin:string){
  if(w.kind==='image')validateImage(w.image,origin);
  if(w.kind==='button'&&!allowedButton(w.href,origin))fail(422,'Use a supported link to this website.');
}
function checkDraft(url:string,id:number,origin:string){
  const u=new URL(url);
  if(u.origin!==origin||u.username||u.password||u.hash||u.pathname!=='/'||u.searchParams.get('page_id')!==String(id)||
    u.searchParams.get('preview')!=='true'||[...u.searchParams].length!==2)fail(409,'The native draft link needs review in WordPress.');
}

async function rights(c:SiteContext){
  const current=await findSite(c.db,c.id);
  if(!current||current.business_id!==c.b||current.platform!=='wordpress'||current.canonical_domain!==c.site.canonical_domain)
    fail(409,'Confirm this WordPress website before continuing.');
  network(current);
  await wpRights(c,'pages');
  const link=await connection<{account:number}>(c.db,c.id,'wordpress');
  if(link?.state!=='connected'||!Number.isSafeInteger(link.config.account)||link.config.account<1)fail(409,'Check the WordPress editor connection.');
  return link.config.account;
}
async function imageFor(c:SiteContext,id:number){
  const res=await builderRequest(c,'images/'+id);
  const image=builderImage.safeParse(res.data);
  if(!image.success||image.data.id!==id||!image.data.alt)fail(422,'Choose an existing, accessible image with alternative text.');
  validateImage(image.data,res.origin);
  return image.data;
}

// Thumbnail URLs only come from a validated page of the connected library.
// Never forward browser cookies or the application password to a media URL.
// Keep the whole picker bounded and reject redirect, SVG and HTML responses.
async function thumbnail(c:SiteContext,url:string,signal:AbortSignal):Promise<string|null>{
  try{
    const limit=96*1024;
    const r=await (c.env.SITE_FETCH??fetch)(url,{method:'GET',signal,redirect:'manual',
      headers:{accept:'image/png,image/jpeg,image/webp,image/avif,image/gif'}});
    const mime=(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
    if(r.status!==200||r.redirected||(r.url&&r.url!==url)||!r.body||!/^image\/(jpeg|png|webp|avif|gif)$/.test(mime)
      ||Number(r.headers.get('content-length'))>limit){await r.body?.cancel();return null;}
    const data=new Uint8Array(limit);
    let size=0;
    const reader=r.body.getReader();
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      if(size+value.byteLength>limit){await reader.cancel();return null;}
      data.set(value,size);size+=value.byteLength;
    }
    if(!signatureMatches(mime,data.subarray(0,size)))return null;
    let binary='';
    for(let pos=0;pos<size;pos+=8192)binary+=String.fromCharCode(...data.subarray(pos,Math.min(pos+8192,size)));
    return 'data:'+mime+';base64,'+btoa(binary);
  }catch{return null;}
}

async function sourceFor(c:SiteContext,page:number,account:number):Promise<BuilderSource>{
  const res=await builderRequest(c,'pages/'+page);
  const parsed=builderSource.safeParse(res.data);
  if(!parsed.success)fail(409,'The builder response is unsupported. Review this page in WordPress.');
  const s=parsed.data;
  if(s.origin!==res.origin||!originOK(c,s.origin)||!safePage(s.link,s.origin)||s.page!==page||s.account!==account||
      !distinct(s.widgets)||s.widgets.length>s.elements)fail(409,'Check the builder page, installation and editor account.');
  for(const w of s.widgets)checkWidget(w,s.origin);
  return s;
}

async function createPlan(c:SiteContext,src:BuilderSource,edits:Widget[],reason:string):Promise<BuilderPlan>{
  if(!distinct(edits))fail(422,'Include each widget only once.');
  const {widgets,...source}=src;
  const changes=[];
  for(const after of edits){
    const before=widgets.find(i=>i.id===after.id);
    if(!before || !validEdit(before,after,src.origin))fail(422,'Check the selected widget, plain text, link or media change.');
    checkWidget(after,src.origin);
    if(after.kind==='image'&&!equivalent(after.image,await imageFor(c,after.image.id)))fail(409,'Check the image again in the WordPress library.');
    changes.push({before,after});
  }
  const h1=(a:Widget[])=>a.filter(x=>x.kind==='heading'&&x.tag==='h1').length;
  if(h1(widgets.map(w=>edits.find(x=>x.id===w.id)??w))>Math.max(1,h1(widgets)))fail(422,'Keep a single main heading for the page.');
  return builderPlan.parse({...source,changes,reason});
}
async function review(c:SiteContext,row:Row):Promise<BuilderReview>{
  const {json,account,page,proof,...item}=row;
  const p=builderPlan.safeParse(JSON.parse(json));
  if(!p.success||await checksum(c,row.id,json)!==row.digest||p.data.page!==page||p.data.account!==account||
    !originOK(c,p.data.origin)||!safePage(p.data.link,p.data.origin))fail(409,'Saved Elementor review could not be verified.');
  for(const item of p.data.changes){
    checkWidget(item.before,p.data.origin);
    checkWidget(item.after,p.data.origin);
    if(!validEdit(item.before,item.after,p.data.origin))fail(409,'Recheck the proposed changes in WordPress.');
  }
  if(item.state==='draft'&&item.preview&&item.draftId&&proof)checkDraft(item.preview,item.draftId,p.data.origin);
  else item.preview=null;
  return {...item,plan:p.data};
}
const byId=(c:SiteContext,id:string)=>c.db.prepare(select+' AND id=?').bind(...identity(c),id).first<Row>();

// A review can authorize exactly one request to create an unpublished copy.
// Recoveries use GET with the original key, even after a timeout. No automatic
// retry, update, deletion or publication is exposed by the connector.
async function nativeDraft(c:SiteContext,row:Row,plan:BuilderPlan,account:number,write:boolean){
  const edits=plan.changes.map(x=>x.after);
  const path='pages/'+plan.page+'/drafts/'+row.id;
  if(account!==row.account)fail(409,'The approved WordPress account has changed.');
  if(write){
    if(!canPublish(c.env))fail(403,'Preparing a native copy requires production Studio.');
    if(row.state!=='review')fail(409,'This review has already been used.');
    const current=await sourceFor(c,row.page,account);
    if(current.digest!==plan.digest||!equivalent(await createPlan(c,current,edits,plan.reason),plan))fail(409,'The original changed. Read the current page and prepare a new proposal.');
    if(await rights(c)!==account)fail(409,'Confirm the current editor account.');
    const lock=await c.db.prepare(`UPDATE elementor_reviews SET state='creating',decided_by=?,decided_at=CURRENT_TIMESTAMP
      WHERE id=? AND website_id=? AND business_id=? AND domain=? AND digest=? AND state='review' RETURNING id`)
      .bind(c.user,row.id,...identity(c),row.digest).first();
    if(!lock)fail(409,'Another reviewer already acted on this proposal.');
    await audit(c.db,c.b,c.user,'builder.authorize','elementor_review',row.id,{website:c.id,page:row.page,digest:row.digest}).run();
  }else if(!['draft','creating','unconfirmed','changed'].includes(row.state))fail(409,'There is no native draft to verify.');
  try{
    const res=await builderRequest(c,path,write?{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({source:plan.digest,edits})}:{});
    const result=receipt.safeParse(res.data);
    if(!result.success)fail(409,'Review the WordPress draft in the native editor.');
    const r=result.data;
    if(res.origin!==plan.origin||r.origin!==plan.origin||r.account!==account||r.draft===row.page||r.page!==row.page||r.key!==row.id||
        r.source!==plan.digest||!equivalent(r.edits,edits)||row.draftId!==null&&(row.draftId!==r.draft||row.proof!==r.proof||row.preview!==r.preview))
      fail(409,'The returned draft does not match this review.');
    checkDraft(r.preview,r.draft,plan.origin);
    if(await rights(c)!==account)fail(409,'The connection changed during preparation.');
    const stored=await c.db.prepare(`UPDATE elementor_reviews SET state='draft',draft_id=?,draft_digest=?,preview=?,checked_at=CURRENT_TIMESTAMP
      WHERE id=? AND website_id=? AND business_id=? AND domain=? AND digest=? AND state IN ('creating','draft','unconfirmed','changed')
      AND (draft_id IS NULL OR (draft_id=? AND draft_digest=? AND preview=?)) RETURNING id`)
      .bind(r.draft,r.proof,r.preview,row.id,...identity(c),row.digest,r.draft,r.proof,r.preview).first();
    if(!stored)fail(409,'The saved draft no longer matches this proposal.');
    await audit(c.db,c.b,c.user,write?'builder.draft':'builder.verify','elementor_review',row.id,{website:c.id,draft:r.draft,proof:r.proof}).run();
    return respond({review:await review(c,(await byId(c,row.id))!)});
  }catch(error){
    // A provider failure may occur after insert. Never represent an
    // unconfirmed copy as absent or as an approved publication.
    const next=row.draftId===null?'unconfirmed':'changed';
    await c.db.prepare(`UPDATE elementor_reviews SET state=?,checked_at=CURRENT_TIMESTAMP
      WHERE id=? AND website_id=? AND business_id=? AND domain=? AND digest=? AND state=?
        AND coalesce(checked_at,'')=coalesce(?,'')`)
      .bind(next,row.id,...identity(c),row.digest,write?'creating':row.state,row.checkedAt).run();
    await audit(c.db,c.b,c.user,'builder.unverified','elementor_review',row.id,{website:c.id,phase:write?'create':'verify',
      status:error instanceof HttpError?error.status:null}).run();
    fail(409,'Studio could not confirm the draft. Check Pages in WordPress and use Verify. A draft may already exist.');
  }
}

export async function elementor(c:SiteContext){
  requireAccess(!c.session.service&&(c.edit||c.review));
  network(c.site);
  const account=await rights(c);
  if(c.request.method==='GET'){
    const q=c.url.searchParams;
    if(!q.size){
      const rows=await c.db.prepare(select+' AND editor_account=? ORDER BY rowid DESC LIMIT 20')
        .bind(...identity(c),account).all<Row>();
      return respond({reviews:await Promise.all(rows.results.map(row=>review(c,row)))});
    }
    requireAccess(c.edit);
    if(q.size!==1)fail(400,'Choose one page or library item.');
    await rate(c.db,'builder-source:'+c.id+':'+c.user,25);
    if(q.has('page')){
      const page=builderId.parse(Number(q.get('page')));
      return respond({source:await sourceFor(c,page,account)});
    }
    if(q.has('library')){
      const page=z.coerce.number().int().min(1).max(999).parse(q.get('library'));
      const res=await builderRequest(c,'library/'+page);
      const list=builderLibrary.safeParse(res.data);
      if(!list.success||list.data.origin!==res.origin||list.data.page!==page||list.data.account!==account||!originOK(c,res.origin))
        fail(409,'The selected library could not be confirmed.');
      for(const item of list.data.items){
        validateImage(item.image,res.origin);
        validateImage({...item.image,url:item.thumbnail},res.origin);
      }
      const items=list.data.items;
      if(new Set(items.map(v=>v.image.id)).size!==items.length)fail(409,'Check the images in this library.');
      const thumbnails:Record<number,string|null>={};
      const signal=AbortSignal.timeout(6000);
      for(let i=0;i<items.length;i+=4)await Promise.all(items.slice(i,i+4).map(async item=>{
        thumbnails[item.image.id]=signal.aborted?null:await thumbnail(c,item.thumbnail,signal);
      }));
      if(await rights(c)!==account)fail(409,'The connection changed while reading this library.');
      return respond({library:list.data,thumbnails});
    }
    if(q.has('image'))return respond({image:await imageFor(c,builderId.parse(Number(q.get('image'))))});
    fail(400,'Unknown builder selection.');
  }
  if(c.request.method!=='POST')fail(405,'Unknown builder operation.');
  const op=operation.parse(await readBody(c.request,48000));
  if(op.action==='propose'){
    requireAccess(c.edit);
    await rate(c.db,'builder-plan:'+c.id+':'+c.user,12,600);
    const src=await sourceFor(c,op.page,account);
    if(src.digest!==op.source)fail(409,'The page changed. Reopen it before saving this proposal.');
    const plan=await createPlan(c,src,op.edits,op.reason);
    if(await rights(c)!==account)fail(409,'The WordPress account changed.');
    const id=crypto.randomUUID(),text=JSON.stringify(plan),hash=await checksum(c,id,text);
    await c.db.batch([
      c.db.prepare(`INSERT INTO elementor_reviews(id,website_id,business_id,domain,editor_account,page_id,digest,plan_json,created_by)
        VALUES(?,?,?,?,?,?,?,?,?)`).bind(id,...identity(c),account,op.page,hash,text,c.user),
      audit(c.db,c.b,c.user,'builder.propose','elementor_review',id,{website:c.id,page:op.page,count:op.edits.length,digest:hash})
    ]);
    return respond({review:await review(c,(await byId(c,id))!)},201);
  }
  requireAccess(op.action==='dismiss'?c.review:c.owner);
  const row=await byId(c,op.id);
  if(!row||row.account!==account||row.digest!==op.digest)fail(409,'Open the exact saved review for this website.');
  const saved=await review(c,row);
  if(op.action==='dismiss'){
    const changed=await c.db.prepare(`UPDATE elementor_reviews SET state='dismissed',decided_by=?,decided_at=CURRENT_TIMESTAMP
        WHERE id=? AND website_id=? AND business_id=? AND domain=? AND digest=? AND state='review' RETURNING id`)
      .bind(c.user,row.id,...identity(c),op.digest).first();
    if(!changed)fail(409,'The review is no longer pending.');
    await audit(c.db,c.b,c.user,'builder.dismiss','elementor_review',row.id,{website:c.id,digest:row.digest}).run();
    return respond({review:await review(c,(await byId(c,row.id))!)});
  }
  await rate(c.db,'builder-draft:'+c.id+':'+c.user,15,600);
  return nativeDraft(c,row,saved.plan,account,op.action==='create');
}
