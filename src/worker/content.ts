import {articleSections,researchUrl} from '../shared/article-text';
import {layout,profileStatement,verifyLayoutSource,staticRenderer} from './layout-profile';
import {network} from './sites';
import {getPage,pilot} from './documents';
import {z} from 'zod';
import {pageSchema,publicPath,section,type PageData} from '../shared/astro';
import {changes,type Evidence,type Decision,type Version} from '../shared/documents';
import {addDoc,adapterFor,createSource,docView,document,fields,inspect,previewContent,reviewedInput,type Doc} from './documents';
import {audit,digest,fail,rate,readBody,requireAccess,respond,HttpError} from './policy';
import type {SiteContext} from './sites';

const uuid=z.uuid();
const source=z.url({protocol:/^https$/}).max(1000).refine(value=>{
  const u=new URL(value);return !u.username&&!u.password&&!u.port;
});
const selectors={path:publicPath.default('/'),wp:z.object({type:z.enum(['posts','pages']),postId:z.number().int().positive()}).optional()};
const description=z.string().trim().min(3).max(300);
const create=z.object({action:z.literal('create'),path:publicPath,title:z.string().trim().min(2).max(150),kind:z.enum(['new','article']),sources:z.array(source).max(15).default([])});
const actions=z.discriminatedUnion('action',[
 z.object({action:z.literal('check-layout')}).strict(),
 z.object({action:z.literal('inspect'),...selectors}),
 z.object({action:z.literal('import'),...selectors,sourceHash:z.string().regex(/^[a-f0-9]{64}$/)}),
 create,
 z.object({action:z.literal('article'),postId:uuid,version:z.number().int().positive().optional()}),
 z.object({action:z.literal('preview'),doc:uuid,page:pageSchema}),
 z.object({action:z.literal('save'),doc:uuid,page:pageSchema,summary:description,parent:uuid.nullable()}),
 z.object({action:z.literal('restore'),doc:uuid,revision:uuid.nullable(),parent:uuid.nullable()}),
 z.object({action:z.literal('block'),label:z.string().trim().min(2).max(70),block:section}),
 z.object({action:z.literal('decision'),doc:uuid,revision:uuid,hash:z.string().regex(/^[a-f0-9]{64}$/),
   decision:z.enum(['review','accepted','changes','declined']),feedback:z.string().trim().max(1200).default('')}),
]);
export type Row={id:string;document_id:string;parent_id:string|null;author_id:string;author_type:'user'|'agent';requested_by:string;
  state:string;summary:string;review_hash:string;page_json:string;evidence_json:string;created_at:string;restored_from:string|null;article_version?:number|null};
export type Author={type:'user'|'agent';id:string;requester:string;evidence?:Evidence[]};
export async function revision(c:SiteContext,doc:Doc,id:string){
  const r=await c.db.prepare('SELECT * FROM content_revisions WHERE id=? AND website_id=? AND document_id=?')
    .bind(id,c.id,doc.id).first<Row>();
  if(!r)fail(404,'Revision not found');
  return r;
}
async function list(c:SiteContext){
  const rows=await c.db.prepare(`SELECT d.id,d.path,d.title,d.adapter,d.layout,d.head_revision,d.live_revision,d.updated_at,d.origin_data,d.source_url,r.state
    FROM site_documents d LEFT JOIN content_revisions r ON d.head_revision=r.id WHERE d.website_id=? ORDER BY d.updated_at DESC LIMIT 500`)
    .bind(c.id).all<Doc&{state:string|null}>();
  const blocks=await c.db.prepare('SELECT id,label,block_json FROM reusable_blocks WHERE website_id=? ORDER BY label LIMIT 150')
    .bind(c.id).all<{id:string;label:string;block_json:string}>();
  const adapter=await adapterFor(c);
  return {adapter,layout:adapter==='static'?await layout(c):undefined,documents:rows.results.map(r=>docView(r,r.state)),
    blocks:blocks.results.map(r=>({id:r.id,label:r.label,block:JSON.parse(r.block_json)}))};
}
export async function readContent(c:SiteContext,d:Doc,selected?:string|null){
  const id=selected??d.head_revision;
  const row=id?await revision(c,d,id):null;
  const original=pageSchema.parse(JSON.parse(d.original));
  const page=row?pageSchema.parse(JSON.parse(row.page_json)):original;
  const rows=await c.db.prepare(`SELECT r.id,r.parent_id,r.author_type,r.author_id,r.requested_by,r.state,r.summary,
    r.review_hash,r.created_at,r.restored_from,r.article_version,coalesce(u.display_name,a.label,r.author_id) actor
    FROM content_revisions r LEFT JOIN users u ON u.id=r.author_id AND r.author_type='user'
    LEFT JOIN site_agents a ON a.id=r.author_id AND a.website_id=r.website_id
    WHERE r.document_id=? AND r.website_id=? ORDER BY r.rowid DESC LIMIT 100`).bind(d.id,c.id).all<Row&{actor:string}>();
  const decisions=await c.db.prepare(`SELECT x.revision_id,x.decision,x.feedback,x.created_at createdAt,u.display_name user
    FROM content_decisions x JOIN content_revisions r ON r.id=x.revision_id JOIN users u ON u.id=x.user_id
    WHERE r.website_id=? AND r.document_id=? ORDER BY x.rowid DESC LIMIT 300`).bind(c.id,d.id).all<Decision&{revision_id:string}>();
  const versions:Version[]=rows.results.map(v=>({id:v.id,parent:v.parent_id,summary:v.summary,author:v.actor,
    authorType:v.author_type,requestedBy:v.requested_by,restoredFrom:v.restored_from,articleVersion:v.article_version??undefined,hash:v.review_hash,createdAt:v.created_at,
    state:v.state,feedback:decisions.results.filter(x=>x.revision_id===v.id)}));
  const live=d.live_revision&&d.live_revision!==row?.id?JSON.parse((await revision(c,d,d.live_revision)).page_json):original;
  const {html}=await previewContent(c,d,page);
  return {doc:docView(d,versions[0]?.state??null),page,original,editable:fields(d),html,
    revision:versions.find(v=>v.id===id)??null,versions,changes:changes(live,page),evidence:row?JSON.parse(row.evidence_json):[]};
}
export async function writeRevision(c:SiteContext,d:Doc,data:PageData,parent:string|null,summary:string,
  author:Author={type:'user',id:c.user,requester:c.user},restoredFrom:string|null=null,articleVersion?:number) {
  if(author.type==='user')requireAccess(c.edit);
  if(parent!==d.head_revision)fail(409,'A newer revision exists. Reload and compare before saving.');
  const page=pageSchema.parse(data), pageJson=JSON.stringify(page);
  description.parse(summary);
  if(new TextEncoder().encode(pageJson).length>230_000)fail(413,'Page is too large for a review');
  const {media}=await previewContent(c,d,page);
  const hash=await digest(reviewedInput(d,page,media));
  const id=crypto.randomUUID();
  const pin=JSON.parse(d.origin_data).blogId ? articleVersion??(parent?(await revision(c,d,parent)).article_version:null) : null;
  const statements=[c.db.prepare(`INSERT INTO content_revisions(id,website_id,document_id,parent_id,author_id,author_type,
    requested_by,summary,review_hash,page_json,evidence_json,restored_from,article_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id,c.id,d.id,parent,author.id,author.type,author.requester,summary,hash,pageJson,JSON.stringify(author.evidence??[]),restoredFrom,pin??null),
    audit(c.db,c.b,author.id,restoredFrom?'content.restore':'content.draft','content_revision',id,
      {websiteId:c.id,doc:d.id,parent,restoredFrom,articleVersion:pin??undefined,hash,requestedBy:author.requester},author.type)];
  for(const asset of media.values())statements.push(c.db.prepare(`INSERT INTO media_usages(id,media_asset_id,website_id,usage_type,usage_reference)
    VALUES(?,?,?,?,?)`).bind(crypto.randomUUID(),asset.id,c.id,page.kind==='article'?'blog':'page','revision:'+id));
  try{await c.db.batch(statements);}catch(e){
    if(String(e).includes('Article preparation is stale'))fail(409,'The article has changed. Prepare the current version from Blog.');
    if(String(e).includes('Stale content head'))fail(409,'Revision changed. Reload the latest version.');throw e;}
  return {id,hash};
}
async function article(c:SiteContext,postId:string,version?:number){
  const post=await c.db.prepare(`SELECT title,slug,research_json,content_json,draft_version FROM blog_posts
    WHERE website_id=? AND id=? AND stage='review'`).bind(c.id,postId)
    .first<{title:string;slug:string;research_json:string;content_json:string;draft_version:number}>();
  if(!post)fail(409,'Move the current article to review before preparing a page');
  if(version!==undefined&&post.draft_version!==version)fail(409,'The article has changed. Reopen the current version from Blog.');
  const links=z.array(z.object({url:source.refine(value=>researchUrl(value,true))})).min(1).max(15).safeParse(JSON.parse(post.research_json).sources);
  if(!links.success)fail(422,'Add one to 15 public HTTPS sources before preparing the article.');
  const sources=links.data.map(x=>x.url);
  const article=z.object({body:z.string().trim().min(10).max(100000),metaTitle:z.string().optional(),metaDescription:z.string().optional()}).safeParse(JSON.parse(post.content_json));
  if(!article.success)fail(422,'Enter the article body before preparing a page. Use at least ten characters.');
  const content=article.data;
  const path=publicPath.parse('/blog/'+post.slug+'/');
  const prior=await c.db.prepare('SELECT id,origin_data FROM site_documents WHERE website_id=? AND path=?').bind(c.id,path)
    .first<{id:string;origin_data:string}>();
  if(prior&&JSON.parse(prior.origin_data).blogId!==postId)fail(409,'A different page already uses this address');
  const sections=articleSections(content.body);
  if(!z.array(section).max(42).safeParse(sections).success)
    fail(422,'Split long text using ## headings. Use up to 42 sections with at most 6,000 characters each.');
  const d=prior?await document(c,prior.id):await addDoc(c,await createSource(c,path,post.title,'article',sources,postId));
  const page=pageSchema.parse({...JSON.parse(d.original),title:d.adapter==='wordpress'?post.title:content.metaTitle||post.title,headline:post.title,
    description:content.metaDescription||'',sections,sources});
  await writeRevision(c,d,page,d.head_revision,'Article ready for review',{type:'user',id:c.user,requester:c.user,
    evidence:sources.map(url=>({source:'Article research',url,observation:'Source selected by the author'}))},null,post.draft_version);
  return readContent(c,await document(c,d.id));
}
export async function content(c:SiteContext){
  const {request,db,user,id,b,url}=c;
  if(request.method==='GET'){
    const doc=url.searchParams.get('doc');
    if(!doc)return respond(await list(c));
    return respond(await readContent(c,await document(c,uuid.parse(doc)),url.searchParams.get('revision')));
  }
  const op=actions.parse(await readBody(request,300_000));
  if(op.action==='decision'){
    requireAccess(op.decision==='review'?c.edit:c.review,'Reviewer access required');
    if(['changes','declined'].includes(op.decision)&&!op.feedback)fail(400,'Explain what needs to change.');
    const doc=await document(c,op.doc),rev=await revision(c,doc,op.revision);
    if(doc.head_revision!==rev.id||rev.review_hash!==op.hash||rev.state!==(op.decision==='review'?'draft':'review'))
      fail(409,'Only the current revision can move through review. Reload the page.');
    await previewContent(c,doc,pageSchema.parse(JSON.parse(rev.page_json)));
    await db.batch([
      db.prepare(`INSERT INTO content_decisions(id,revision_id,user_id,decision,review_hash,feedback) VALUES(?,?,?,?,?,?)`)
        .bind(crypto.randomUUID(),rev.id,user,op.decision,op.hash,op.feedback),
      audit(db,b,user,'content.'+op.decision,'content_revision',rev.id,{websiteId:id,hash:op.hash})]);
    return respond(await readContent(c,doc));
  }
  requireAccess(c.edit,'Editor access required');
  switch(op.action){
    case 'check-layout':{
      network(c.site);
      if(c.site.platform!=='repository'||pilot(c.site))fail(409,'This site uses another layout adapter.');
      await rate(c.db,'layout:'+c.id,6,3600);
      const sample=await verifyLayoutSource(await getPage(c,'/'),c.site.canonical_domain,'/');
      await db.batch([profileStatement(db,id,c.site.canonical_domain,user,sample),
        audit(db,b,user,'layout.verify','website',id,{renderer:staticRenderer,...sample.fields})]);
      return respond(await list(c));
    }
    case 'inspect':
    case 'import':{
      let sourceData;
      try{sourceData=await inspect(c,op.path,op.wp);}
      catch(e){if(e instanceof HttpError)throw e;fail(502,'Could not safely read this page. Check the address and crawl policy.');}
      const {page,sourceHash,adapter,url:sourceUrl}=sourceData;
      if(op.action==='inspect')return respond({page,sourceHash,path:page.path,adapter,url:sourceUrl});
      if(op.sourceHash!==sourceHash)fail(409,'The source has changed. Inspect it again.');
      return respond(await readContent(c,await addDoc(c,sourceData)),201);
    }
    case 'create':return respond(await readContent(c,await addDoc(c,await createSource(c,op.path,op.title,op.kind,op.sources))),201);
    case 'article':return respond(await article(c,op.postId,op.version),201);
    case 'block':{
      if(op.block.type==='original')fail(409,'Original sections belong to one page. Save a new block instead.');
      if(JSON.stringify(op.block).length>20000)fail(413,'Reusable block is too large');
      await db.batch([
        db.prepare(`INSERT INTO reusable_blocks(id,website_id,label,block_json,created_by) VALUES(?,?,?,?,?)
          ON CONFLICT(website_id,label) DO UPDATE SET block_json=excluded.block_json,created_by=excluded.created_by`)
          .bind(crypto.randomUUID(),id,op.label,JSON.stringify(op.block),user),
        audit(db,b,user,'block.save','website',id,{label:op.label})]);
      return respond(await list(c));
    }
    case 'preview':{
      await rate(db,'preview:'+user+':'+id,60);
      return respond({html:(await previewContent(c,await document(c,op.doc),op.page)).html});
    }
    case 'save':
    case 'restore':{
      const doc=await document(c,op.doc);
      if(op.action==='save')await writeRevision(c,doc,op.page,op.parent,op.summary);
      else{
        const prior=op.revision?await revision(c,doc,op.revision):null;
        await writeRevision(c,doc,JSON.parse(prior?.page_json??doc.original),op.parent,
          prior?'Restore '+prior.id.slice(0,8):'Restore imported original',undefined,prior?.id??null);
      }
      return respond(await readContent(c,await document(c,op.doc)),201);
    }
  }
}
