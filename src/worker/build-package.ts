import {unzipSync} from 'fflate';
import {z} from 'zod';
import {digest,fail,respond,safeHeaders} from './policy';
import {safeFrame} from './frame';
import {renderer,mediaFolder} from './documents';
import type {SiteContext} from './sites';
import {publicPath,readPage} from '../shared/astro';

const sha=z.string().regex(/^[a-f0-9]{40}$/);
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const revision=z.object({revisionId:z.uuid(),hash,templateHash:hash});
export const buildMarker=z.object({version:z.literal(1),site:z.string(),domain:z.string(),
  adapter:z.string(),renderer:hash,commit:sha,pages:z.record(z.string(),revision)});
export type ExpectedBuild={site:string;domain:string;path:string;head:string;digest:string;revision?:string|null;htmlHash?:string|null;editorHash?:string|null;templateHash?:string};
export type Part={offset:number;length:number;hash:string};
export type PackageIndex={files:Record<string,Part>;path:string;bytes:number;digest:string};
const types:Record<string,string>={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',avif:'image/avif',webp:'image/webp',
  webm:'video/webm',mp4:'video/mp4',css:'text/css; charset=utf-8',woff2:'font/woff2',woff:'font/woff'};
const validPath=(name:string)=>/^[A-Za-z0-9_-][a-zA-Z0-9_./-]{0,280}$/.test(name)&&
  !name.includes('..')&& !name.includes('//')&&!name.includes('/.')&&!name.includes('\\');
const mime=(name:string)=>{const ext=name.slice(name.lastIndexOf('.')+1).toLowerCase();return Object.hasOwn(types,ext)?types[ext]:null;};
const mb=1048576;
export const maxArchive=22*mb;
const decode=(bytes:Uint8Array)=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
const issue='This build does not match the site, renderer, reviewed commit or page.';

/** Parse only the current document, the public build receipt and display-only
 * files. No scripts, archives, executable markup or paths from HTTP inputs. */
export async function unpack(bytes:Uint8Array,expected:ExpectedBuild){
  if(bytes.length>maxArchive)fail(413,'Build archive exceeds 22 MiB.');
  if(!hash.safeParse(expected.digest).success||await digest(bytes)!==expected.digest)fail(409,'Artifact digest mismatch.');
  const path=publicPath.parse(expected.path).slice(1)+'index.html';
  let total=0,count=0,selected=0;
  const seen=new Set<string>();
  const data=unzipSync(bytes,{filter:file=>{
    const name=file.name;
    if(++count>2000||!validPath(name)||seen.has(name))fail(422,'Invalid or ambiguous artifact path.');
    seen.add(name);
    if(name!==path&&name!=='studio-build.json'&&!mime(name))return false;
    if(++selected>500||(total+=file.originalSize)>28*mb||file.originalSize>20*mb||
      ((name===path||name.endsWith('.json')||name.endsWith('.css'))&&file.originalSize>1_500_000)||
      ![0,8].includes(file.compression))fail(413,'Artifact exceeds review limits.');
    return true;
  }});
  if(!data[path]?.length||!data['studio-build.json'])fail(409,'Missing build marker or page.');
  const marker=buildMarker.parse(JSON.parse(decode(data['studio-build.json'])));
  if(marker.site!==expected.site||marker.domain!==expected.domain||marker.adapter!=='astro-structured'||
    marker.renderer!==renderer||marker.commit!==expected.head)fail(409,issue);
  const receipt=marker.pages[expected.path];
  const htmlHash=await digest(data[path]);
  if(expected.revision&&(!receipt||receipt.revisionId!==expected.revision||receipt.hash!==htmlHash||
    receipt.templateHash!==expected.templateHash))fail(409,issue);
  if(expected.htmlHash&&expected.htmlHash!==htmlHash)fail(409,'The build output differs from the accepted page. Review a fresh import.');
  const files:Record<string,Part>=Object.create(null);
  const pieces:Uint8Array[]=[];
  let size=0;
  for(const name of Object.keys(data).sort()){
    if(name==='studio-build.json')continue;
    const bytes=data[name];
    if(!bytes.byteLength)continue;
    const sha256=await digest(bytes);
    if(name.startsWith('studio-media/')&&name.split('/')[1].split('.')[0]!==sha256)fail(409,'Build media hash mismatch.');
    files[name]={offset:size,length:bytes.length,hash:sha256};
    pieces.push(bytes);size+=bytes.length;
  }
  const html=decode(data[path]);
  if(expected.editorHash&&expected.editorHash!==await digest(JSON.stringify(readPage(html,expected.path))))
    fail(409,'The compiled page differs from the accepted editor preview.');
  for(const [,media]of html.matchAll(/(?:src|poster)="\/(studio-media\/[^"]+)"/g)){
    if(!files[media])fail(409,'A referenced image or video is missing from the build.');
  }
  const bundle=new Uint8Array(size);
  let start=0;
  for(const part of pieces){bundle.set(part,start);start+=part.length;}
  return {bundle,manifest:{files,path,bytes:size,digest:expected.digest} as PackageIndex,htmlHash};
}
export const buildKey=(id:string,release:string,hash:string)=>'private-builds/'+id+'/'+release+'/'+hash;
export const rootUrl=(c:SiteContext,id:string)=>c.url.origin+'/api/businesses/'+c.b+'/websites/'+c.id+'/studio/build/'+id+'/';

export async function archiveFromGitHub(c:SiteContext,url:string,headers:Record<string,string>,expectedSize:number){
  if(!Number.isSafeInteger(expectedSize)||expectedSize<1||expectedSize>maxArchive)fail(413,'Check artifact size before preview.');
  const fetcher=c.env.PROVIDER_FETCH??fetch;
  const options={method:'GET',redirect:'manual' as const,signal:AbortSignal.timeout(45_000)};
  const redirect=await fetcher(url,{...options,headers});
  const location=redirect.headers.get('location');
  await redirect.body?.cancel();
  if(redirect.status!==302||!location)fail(502,'GitHub did not return an artifact download.');
  const target=new URL(location);
  if(target.protocol!=='https:'||target.username||target.password||target.port||
    !/^([a-z0-9-]+\.)+(?:blob\.core\.windows\.net|actions\.githubusercontent\.com|githubusercontent\.com)$/.test(target.hostname))
    fail(403,'Unknown GitHub download origin.');
  // Signed artifact URLs are temporary credentials. Never persist them, follow
  // further redirects or include an installation token in this second request.
  const result=await fetcher(target,options);
  if(result.status!==200||!result.body)fail(502,'Unable to read the GitHub artifact.');
  const reader=result.body.getReader();
  const bytes=new Uint8Array(expectedSize);
  let start=0;
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    if(start+value.byteLength>expectedSize){await reader.cancel();fail(413,'Unexpected archive size.');}
    bytes.set(value,start);start+=value.byteLength;
  }
  if(start!==expectedSize)fail(502,'The build download was incomplete.');
  return bytes;
}
async function readPart(c:SiteContext,release:string,index:PackageIndex,path:string){
  const file=Object.hasOwn(index.files,path)&&index.files[path];
  if(!file)fail(404,'Build resource not found');
  const obj=await c.env.MEDIA?.get(buildKey(c.id,release,index.digest),{range:{offset:file.offset,length:file.length}});
  if(!obj)fail(404,'This preview is unavailable. Recheck the pull request.');
  const data=new Uint8Array(await obj.arrayBuffer());
  if(data.byteLength!==file.length||await digest(data)!==file.hash)fail(409,'The stored artifact did not pass integrity checks.');
  return data;
}
const rewriteCSS=(s:string,root:string)=>s.replace(/url\(\s*(["']?)\/(?!\/)/gi,(_m,q)=>'url('+q+root);
export async function previewBuild(c:SiteContext,id:string,index:PackageIndex){
  const data=await readPart(c,id,index,index.path),root=rootUrl(c,id);
  return safeFrame(rewriteCSS(decode(data),root),c.site.canonical_domain,c.url.origin,mediaFolder(c),root);
}
export async function buildFile(c:SiteContext,resource:string){
  const match=/^build\/([0-9a-f-]{36})\/(.+)$/.exec(resource);
  if(!match||!validPath(match[2]))fail(404,'Missing build resource');
  const [,id,name]=match;
  const type=mime(name);
  if(!type)fail(404,'Unsupported build resource');
  const row=await c.db.prepare(`SELECT manifest_json FROM site_releases WHERE id=? AND website_id=?
    AND state IN ('ready','approved','merging','deploying','live')`).bind(id,c.id).first<string>('manifest_json');
  if(!row)fail(404,'Preview unavailable');
  const index=JSON.parse(row) as PackageIndex;
  if(!index.files)fail(404,'Preview unavailable');
  const data=await readPart(c,id,index,name);
  const headers=new Headers({...safeHeaders,'content-type':type,'cross-origin-resource-policy':'same-origin','accept-ranges':'bytes'});
  if(name.endsWith('.css'))return new Response(rewriteCSS(decode(data),rootUrl(c,id)),{headers});
  const range=c.request.headers.get('range');
  if(range){
    const parts=/^bytes=(\d+)-(\d*)$/.exec(range);
    const start=Number(parts?.[1]),end=Math.min(parts?.[2]?Number(parts[2]):data.length-1,data.length-1);
    if(!parts||!Number.isSafeInteger(start)||start>end)return respond({error:'Unsupported range'},416);
    headers.set('content-range','bytes '+start+'-'+end+'/'+data.length);
    return new Response(data.slice(start,end+1),{headers,status:206});
  }
  return new Response(data,{headers});
}
