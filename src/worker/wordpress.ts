import {z} from 'zod';
import {audit,fail,rate,requireAccess,respond} from './policy';
import type {SiteContext} from './sites';
import {network} from './sites';
import {connect,connection,remote} from './providers';
import {credential,saveCredential} from './vault';
import {inScope} from './public-site';

type Auth={host:string;username:string;password:string};
type WPRights={pages:boolean;posts:boolean;media:boolean;canPublishPages:boolean;canPublishPosts:boolean;account:number};
const auth=(login:Auth)=>'Basic '+btoa(Array.from(new TextEncoder().encode(login.username+':'+login.password.replaceAll(' ','')),v=>String.fromCharCode(v)).join(''));
async function requestWp<T>(c:SiteContext,login:Auth,path:string,options:RequestInit={},builder=false) {
  network(c.site);
  const prefix=builder?'/wp-json/webxni-drafts/v1/':'/wp-json/wp/v2/';
  const url=new URL(prefix+path,'https://'+login.host);
  if(!inScope(url,c.site.canonical_domain)||url.hostname!==login.host||!url.pathname.startsWith(prefix))fail(403,'WordPress origin changed');
  const headers=new Headers(options.headers);
  headers.set('authorization',auth(login));
  headers.set('accept','application/json');
  if(builder)headers.set('x-webxni-builder','1');
  return remote<T>(c.env,'WordPress',url.toString(),{...options,headers},3_000_000);
}
export async function connectWordPress(c:SiteContext,login:Auth) {
  network(c.site);requireAccess(c.owner);
  if(![c.site.canonical_domain,'www.'+c.site.canonical_domain].includes(login.host))fail(400,'Choose the exact WordPress hostname');
  if(login.username.includes(':')||!/^[a-z0-9]{24}$/i.test(login.password.replaceAll(' ','')))fail(400,'Use a WordPress application password for a dedicated account.');
  await rate(c.db,'wp-setup:'+c.id,4,600);
  const index=await remote<{home:string;url:string;namespaces:string[];authentication?:Record<string,unknown>}>(
    c.env,'WordPress index','https://'+login.host+'/wp-json/');
  if(!index.namespaces?.includes('wp/v2')||!index.authentication?.['application-passwords']
    ||![index.home,index.url].every(x=>{try{return new URL(x).origin==='https://'+login.host&&new URL(x).pathname==='/';}catch{return false;}}))
    fail(409,'Use a root installation with HTTPS and application passwords. Verify the public WordPress URL.');
  const user=await requestWp<{id:number;capabilities:Record<string,boolean>}>(c,login,'users/me?context=edit&_fields=id,capabilities');
  const rights=user.capabilities;
  if(!user.id||!rights)fail(403,'WordPress did not confirm your account capabilities');
  const state:WPRights={pages:!!rights.edit_pages,posts:!!rights.edit_posts,media:!!rights.upload_files,
    canPublishPages:!!rights.publish_pages,canPublishPosts:!!rights.publish_posts,account:user.id};
  await c.db.batch([await saveCredential(c.env,c.id,'wordpress',c.user,login),connect(c.db,c.id,'wordpress','connected',state,true),
    c.db.prepare(`INSERT INTO site_inventory(website_id,platform,adapter_verified_at) VALUES(?,'wordpress',CURRENT_TIMESTAMP)
      ON CONFLICT(website_id) DO UPDATE SET platform='wordpress',adapter_verified_at=CURRENT_TIMESTAMP`).bind(c.id),
    audit(c.db,c.b,c.user,'wordpress.connect','website',c.id,{account:user.id})]);
}
export async function wp<T>(c:SiteContext,path:string,options:RequestInit={}) {
  const login=await credential<Auth>(c.env,c.id,'wordpress');
  if(!login)fail(409,'Connect WordPress for this website first');
  return requestWp<T>(c,login,path,options);
}
export async function builderRequest(c:SiteContext,path:string,options:RequestInit={}){
  const login=await credential<Auth>(c.env,c.id,'wordpress');
  if(!login)fail(409,'Connect a dedicated WordPress editor for this website.');
  const write=options.method==='POST';
  if(!/^(?:pages\/[1-9]\d{0,8}(?:\/drafts\/[a-f0-9-]{36})?|images\/[1-9]\d{0,8}|library\/[1-9]\d{0,2})$/.test(path)||
     (write&&!path.includes('/drafts/'))||!['GET','POST'].includes(options.method||'GET'))fail(400,'Unknown draft operation.');
  return {origin:'https://'+login.host,data:await requestWp<unknown>(c,login,path,options,true)};
}
export const wpType=z.enum(['pages','posts']);
const text=z.object({raw:z.string().optional(),rendered:z.string().optional()});
export const wpRecord=z.object({
  webxni_elementor:z.boolean().optional(),id:z.number().int().positive(),slug:z.string(),status:z.string(),modified_gmt:z.string(),title:text,
  link:z.string(),content:text.optional(),excerpt:text.optional(),featured_media:z.number().optional(),
  template:z.string().optional(),permalink_template:z.string().optional(),generated_slug:z.string().optional(),type:z.string().optional(),password:z.string().optional(),
});
export type WPRecord=z.infer<typeof wpRecord>;
export async function wpRights(c:SiteContext,type:'pages'|'posts',publish=false){
  const record=await connection<WPRights>(c.db,c.id,'wordpress');
  if(record?.state!=='connected'||!record.config[type])fail(403,'This WordPress account cannot edit '+type);
  if(publish)requireAccess(c.owner&&(type==='pages'?record.config.canPublishPages:record.config.canPublishPosts),'WordPress publication permission required');
}
export async function wpList(c:SiteContext){
  network(c.site);requireAccess(c.edit);
  const type=wpType.parse(c.url.searchParams.get('type')??'pages');
  await wpRights(c,type);
  const page=z.coerce.number().int().positive().max(500).parse(c.url.searchParams.get('page')??1);
  await rate(c.db,'wp:'+c.user+':'+c.id,30);
  const items=z.array(wpRecord).parse(await wp(c,type+'?context=edit&status=publish,draft&per_page=40&page='+page+'&_fields=id,link,slug,status,modified_gmt,title,password,webxni_elementor'));
  return respond({items:items.filter(i=>!i.password&&inScope(new URL(i.link),c.site.canonical_domain)).map(i=>({
    id:i.id,slug:i.slug,status:i.status,builder:i.webxni_elementor||false,title:i.title.raw??'',url:new URL(i.link).origin+new URL(i.link).pathname,modified:i.modified_gmt})),page,more:items.length===40});
}
export async function wpPage(c:SiteContext,type:'pages'|'posts',postId:number){
  await wpRights(c,type);
  const post=wpRecord.parse(await wp(c,type+'/'+postId+'?context=edit&_fields=id,link,slug,status,modified_gmt,title,content,excerpt,webxni_elementor,template,featured_media,type,password,permalink_template,generated_slug'));
  if(post.webxni_elementor||/data-elementor-type\s*=\s*["']wp-(?:page|post)["']/i.test(post.content?.rendered??''))
    fail(409,'This document uses Elementor. Use Elementor drafts for supported pages or open the native editor.');
  if(!['draft','publish'].includes(post.status)||post.password||!inScope(new URL(post.link),c.site.canonical_domain)||post.id!==postId||post.content?.raw===undefined||post.title.raw===undefined||post.excerpt?.raw===undefined||
     post.type!==type.slice(0,-1))
    fail(409,'Only unprotected site posts and pages with readable source can be imported.');
  return post;
}
