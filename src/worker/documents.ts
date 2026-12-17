import {renderStatic,staticFields} from '../shared/static-layout';
import {staticRenderer,layout,verifyLayoutSource} from './layout-profile';
import {z} from 'zod';
import {readPage,renderPage,editableFields,pageSchema,assetIds,resolveAssets,publicPath,type PageData} from '../shared/astro';
import {digest,fail,requireAccess,audit,rate} from './policy';
import {hostKey,robotsFor,publicGet,boundedText} from './public-site';
import {active,network,type SiteContext,type Site} from './sites';
import {connection} from './providers';
import {safeFrame} from './frame';
import {wpFrom,wpHash,wpMarkup,wpPreview} from './wordpress-editor';
import {wpPage,wpRights} from './wordpress';
import {mediaExtension} from './media';

export const renderer='72678829f98d0672682d41671ccbd1395a3209a7b9607d698ef80e006d0c25c9';
export const pilot=(s:Site)=>s.id==='daniels-main'&&s.business_id==='daniels'&&s.adapter==='astro-structured'&&
  s.canonical_domain==='danielslockkey.com'&&s.repository_full_name==='marvinesu/daniellock-key'&&
  s.production_branch==='main'&&s.cloudflare_project==='daniels-lock-key-preview';
export async function adapterFor(c:SiteContext){
  if(!c.site.enabled||!c.site.authorized)return null;
  if(pilot(c.site))return 'astro' as const;
  if(c.site.platform==='wordpress'&&(await connection(c.db,c.id,'wordpress'))?.state==='connected')return 'wordpress' as const;
  if(await layout(c))return 'static' as const;
  return null;
}
type Capture={adapter:'astro'|'wordpress'|'static';sourceHash:string;templateHash:string;template:string;url:string;
  page:PageData;origin:Record<string,unknown>};
type WPSelector={type:'pages'|'posts';postId:number};
export interface Doc{id:string;website_id:string;path:string;adapter:'astro'|'wordpress'|'static';layout?:'static'|null;source_url:string;template:string;template_hash:string;
  origin_data:string;source_hash:string;original:string;title:string;live_revision:string|null;head_revision:string|null;updated_at:string}
export const docView=(row:Doc,state:string|null)=>({id:row.id,path:row.path,adapter:row.layout??row.adapter,sourceUrl:row.source_url,title:row.title,
  head:row.head_revision,live:row.live_revision,state,updated:row.updated_at,blogId:JSON.parse(row.origin_data).blogId??null});
export async function document(c:SiteContext,id:string){
  const doc=await c.db.prepare('SELECT * FROM site_documents WHERE id=? AND website_id=?').bind(id,c.id).first<Doc>();
  if(!doc)fail(404,'Page not found in this website');
  if(doc.layout==='static')doc.adapter=doc.layout;
  if(doc.adapter!==await adapterFor(c))fail(409,'Reconnect the verified site adapter first.');
  return doc;
}
export async function getPage(c:SiteContext,path:string,expectNew=false){
  network(c.site);
  await rate(c.db,'capture:'+c.id,36);
  const host=c.site.canonical_domain, fetcher=c.env.SITE_FETCH??fetch;
  const policy=await robotsFor(fetcher,host);
  const {response,finalUrl}=await publicGet(fetcher,new URL('https://'+host+path),host,'text/html','page',policy.allows);
  if(expectNew){
    await response.body?.cancel();
    if(response.status!==404||finalUrl.pathname!==path)fail(409,'That URL already exists, redirects, or could not be verified');
    return '';
  }
  if(!response.ok||!response.headers.get('content-type')?.toLowerCase().includes('text/html'))fail(409,'The requested HTML page could not be verified');
  if(finalUrl.pathname!==path||finalUrl.search||hostKey(finalUrl.hostname)!==hostKey(host))fail(409,'Choose the final canonical path');
  return boundedText(response,850000);
}
async function astroSource(c:SiteContext,path:string):Promise<Capture> {
  const template=await getPage(c,path);
  let page:PageData;
  try{page=readPage(template,path);}catch{fail(422,'This page does not match the verified pilot layout');}
  const sourceHash=await digest(JSON.stringify(page));
  let templateHash=sourceHash;
  if(/data-studio-kind=/.test(template)){
    const host=c.site.canonical_domain;
    const {response}=await publicGet(c.env.SITE_FETCH??fetch,new URL('https://'+host+'/studio-build.json'),host,'application/json');
    if(!response.ok)fail(409,'The previous release manifest is unavailable');
    const marker=JSON.parse(await boundedText(response,250000));
    if(marker.site!==c.id||marker.domain!==host||marker.renderer!==renderer||!z.string().regex(/^[a-f0-9]{64}$/).safeParse(marker.pages?.[path]?.templateHash).success)
      fail(409,'Verify the previous build and renderer before reimporting this page');
    templateHash=marker.pages[path].templateHash;
  }
  return {adapter:'astro',sourceHash,templateHash,template,url:'https://'+c.site.canonical_domain+path,page,origin:{renderer}};
}
async function staticSource(c:SiteContext,path:string):Promise<Capture>{
  const template=await getPage(c,path);
  const {page,fields,sourceHash,templateHash}=await verifyLayoutSource(template,c.site.canonical_domain,path);
  return {adapter:'static',page,sourceHash,template,templateHash,url:'https://'+c.site.canonical_domain+path,
    origin:{renderer:staticRenderer,fields}};
}
export async function inspect(c:SiteContext,path:string,wp?:WPSelector):Promise<Capture>{
  requireAccess(c.edit);network(c.site);
  const adapter=await adapterFor(c);
  if(adapter==='astro'&&!wp)return astroSource(c,publicPath.parse(path));
  if(adapter==='static'&&!wp)return staticSource(c,publicPath.parse(path));
  if(adapter==='wordpress'&&wp){
    const post=await wpPage(c,wp.type,wp.postId),hash=await wpHash(post);
    const {page,source,origin}=wpFrom(post,wp.type);
    return {adapter,sourceHash:hash,templateHash:hash,template:source,page,origin,url:'https://'+c.site.canonical_domain+page.path};
  }
  fail(409,'No verified content adapter for this request');
}
const reserved=/^\/(?:services|contact-us|vehicle-lockout|keys-locked-in-car|emergency-vehicle-entry|hollywood)\//;
export async function createSource(c:SiteContext,path:string,title:string,kind:'new'|'article',sources:string[],blogId?:string):Promise<Capture>{
  requireAccess(c.edit);network(c.site);
  if(path==='/'||pilot(c.site)&&reserved.test(path))fail(409,'That route is reserved');
  const adapter=await adapterFor(c);
  if(!adapter)fail(409,'Connect an editor adapter first');
  await getPage(c,path,true);
  const pilotHome=adapter==='astro'?await astroSource(c,'/'):adapter==='static'?await staticSource(c,'/'):null;
  if(adapter==='static'&&!(await layout(c))?.canCreate)fail(409,'This site has no reusable main layout.');
  if(adapter==='wordpress')await wpRights(c,kind==='article'?'posts':'pages');
  const url='https://'+c.site.canonical_domain+path;
  const page=pageSchema.parse({schema:1,path,kind,title,headline:title,intro:'',hero:null,description:'',
    navigation:pilotHome?.page.navigation??[],sections:[],sources});
  const hash=await digest(JSON.stringify(page));
  return {adapter,templateHash:pilotHome?.templateHash??hash,template:pilotHome?.template??'',page,sourceHash:hash,url,
    origin:{...pilotHome?.origin,blogId,type:kind==='article'?'posts':'pages'}};
}
export async function addDoc(c:SiteContext,data:Capture){
  requireAccess(c.edit);
  const id=crypto.randomUUID();
  const {db,b,user,site}=c;
  if(await db.prepare('SELECT 1 FROM site_documents WHERE website_id=? AND path=?').bind(c.id,data.page.path).first())
    fail(409,'This page is already in Studio. Open it from Pages.');
  await db.batch([
    db.prepare(`INSERT INTO site_documents(id,website_id,path,adapter,source_url,template,template_hash,origin_data,source_hash,original,title,created_by,layout)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM operational_sites WHERE id=?)`).bind(id,c.id,data.page.path,data.adapter==='static'?'astro':data.adapter,
        data.url,data.template,data.templateHash,JSON.stringify(data.origin),data.sourceHash,JSON.stringify(data.page),data.page.title,user,data.adapter==='static'?'static':null,site.id),
    audit(db,b,user,'content.import','document',id,{websiteId:c.id,path:data.page.path,sourceUrl:data.url,sourceHash:data.sourceHash,adapter:data.adapter}),
  ]);
  return document(c,id);
}
export type Asset={id:string;media_type:string;content_sha256:string;mime_type:string;r2_key:string;bytes:number};
export async function assets(c:SiteContext,page:PageData){
  const ids=assetIds(page),found=new Map<string,Asset>();
  if(ids.size>40)fail(400,'Choose up to 40 different assets per page');
  if(!ids.size)return found;
  const list=await c.db.prepare(`SELECT id,media_type,content_sha256,mime_type,r2_key,bytes FROM media_assets
    WHERE business_id=? AND website_id=? AND status='active' AND id IN (${[...ids.keys()].map(()=>'?').join(',')})`)
    .bind(c.b,c.id,...ids.keys()).all<Asset>();
  for(const row of list.results){
    if(ids.get(row.id)!==row.media_type||!row.content_sha256)fail(409,'Use a verified media file of the required type');
    found.set(row.id,row);
  }
  if(found.size!==ids.size)fail(409,'A file is missing, archived, or belongs to a different website');
  return found;
}
// Keep the byte representation identical for saving, release review and
// offline verification. Existing revision digests depend on this order.
export function reviewedInput(doc:Doc,page:PageData,media:Map<string,Asset>){
  return JSON.stringify([doc.id,doc.path,doc.template_hash,doc.source_hash,doc.adapter==='static'?staticRenderer:renderer,
    JSON.stringify(page),[...media.values()].map(a=>[a.id,a.content_sha256]).sort()]);
}
export const assetName=(asset:Asset)=>asset.content_sha256+'.'+mediaExtension(asset.mime_type);
export const mediaFolder=(c:SiteContext)=>'/api/businesses/'+c.b+'/media/';
export function fields(doc:Doc){
  const original=JSON.parse(doc.original) as PageData;
  if(doc.adapter==='astro'&&original.kind==='existing')return editableFields(doc.template);
  if(doc.adapter==='static'&&original.kind==='existing')return staticFields(doc.template);
  const wp=doc.adapter==='wordpress';
  return {intro:original.kind!=='existing',hero:!wp,originals:Object.fromEntries(
    original.sections.filter(s=>s.type==='original').map(s=>[s.id,{heading:!!s.heading,body:!!s.body}]))};
}
export async function previewContent(c:SiteContext,doc:Doc,page:PageData){
  active(c.site);
  const prior=JSON.parse(doc.original) as PageData;
  if(page.path!==doc.path||page.kind!==prior.kind)fail(409,'A revision cannot change a URL or page type');
  const root=c.url.origin,folder=mediaFolder(c),host=c.site.canonical_domain;
  const media=await assets(c,page);
  const urls=new Map([...media.keys()].map(id=>[id,root+folder+id+'/content']));
  let html='';
  if(doc.adapter==='static'){
    if(JSON.parse(doc.origin_data).renderer!==staticRenderer||await digest(doc.template)!==doc.template_hash)
      fail(409,'Recheck this page against the current layout adapter.');
    try{html=renderStatic(doc.template,page,host,urls);}
    catch{fail(422,'Keep the original text slots and menu structure. Check the heading and section order.');}
  }else if(doc.adapter==='astro'){
    if(JSON.parse(doc.origin_data).renderer!==renderer)fail(409,'This renderer has changed. Refresh the source before editing.');
    try{html=renderPage(doc.template,page,host,urls);}
    catch{fail(422,'A field or original section is incompatible with this layout. Check the introduction, images and section fields.');}
  }else{
    html=wpPreview(page,wpMarkup(doc.template,resolveAssets(page,id=>urls.get(id)!)));
  }
  return {html:safeFrame(html,host,root,folder),media};
}
