import {parse,type DefaultTreeAdapterMap} from 'parse5';
import {zipSync,unzipSync} from 'fflate';
import {z} from 'zod';
import {githubSource,type SavedFile,type SavedTree} from '../shared/recovery';
import {boundedText,inScope,publicDomain} from './public-site';
import type {SiteFetcher} from './site-onboarding';
import {digest,fail} from './policy';

export type Pin={domain:string;repository:string;sha:string};
const sha=z.string().regex(/^[a-f0-9]{40}$/);
const item=z.object({path:z.string().min(1).max(240),mode:z.string(),type:z.string(),sha,size:z.number().int().nonnegative().optional()});
const tree=z.object({truncated:z.literal(false),sha,tree:z.array(item).max(1500)});
type Entry=z.infer<typeof item>;
const binary=new TextEncoder();
const decoder=new TextDecoder('utf-8',{fatal:true});
const limit=4_000_000;
const fileTypes=/\.(?:html|css|js|jpe?g|png|webp|gif|ico|woff2?|txt|xml)$/i;
const pathOK=(name:string)=>name.split('/').every(part=>/^[A-Za-z0-9_-][A-Za-z0-9_. ()-]*$/.test(part)&&
 !/[ .]$/.test(part)&&!part.includes('..')&&!/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part));
const invalid=()=>fail(422,'Use a verified public static repository with a complete public folder and matching homepage.');
function checkPin(pin:Pin){
  if(!githubSource(pin.repository,pin.sha)||!publicDomain(pin.domain))invalid();
}

function homepage(bytes:Uint8Array,domain:string){
  const page=parse(decoder.decode(bytes));
  const canonical:string[]=[];
  function walk(root:DefaultTreeAdapterMap['parentNode'],depth:number){
    if(depth>96)invalid();
    for(const element of root.childNodes){
      if(!('tagName' in element))continue;
      if(element.tagName==='link'&&element.attrs.some(a=>a.name==='rel'&&a.value.toLowerCase()==='canonical'))
        canonical.push(element.attrs.find(a=>a.name==='href')?.value||'');
      walk(element,depth+1);
    }
  }
  walk(page,0);
  if(canonical.length!==1||!URL.canParse(canonical[0]))invalid();
  const url=new URL(canonical[0]);
  if(!inScope(url,domain)||url.pathname!=='/'||url.search||url.hash)invalid();
}

// SHA-1 identifies Git objects. Independently pin every extracted file and
// the entire deterministic ZIP with SHA-256 for private storage and retrieval.
export async function gitId(type:'tree'|'blob',body:Uint8Array){
  const header=binary.encode(type+' '+body.length+'\0');
  const raw=new Uint8Array(header.length+body.length);
  raw.set(header);raw.set(body,header.length);
  const value=await crypto.subtle.digest('SHA-1',raw);
  return Array.from(new Uint8Array(value),b=>b.toString(16).padStart(2,'0')).join('');
}
function order(a:string,b:string){return a===b?0:a<b?-1:1;}
async function verifyTree(list:Entry[],root:string){
  const dirs=new Map<string,string>([['',root]]);
  const paths=new Set<string>();
  const files:Entry[]=[];
  let bytes=0;
  for(const entry of list){
    const path=entry.path;
    if(!pathOK(path)||paths.has(path.toLowerCase())||path.split('/').length>8)invalid();
    paths.add(path.toLowerCase());
    if(entry.type==='tree'&&entry.mode==='040000'){
      dirs.set(path+'/',entry.sha);
      continue;
    }
    if(entry.type!=='blob'||entry.mode!=='100644'||!fileTypes.test(path))invalid();
    const size=entry.size;
    if(!size||size>(/\.(?:html|css|js|xml|txt)$/i.test(path)?400000:1500000)||(bytes+=size)>limit||files.length>=36)
      fail(413,'Static recovery is limited to 36 files and 4 MB.');
    files.push(entry);
  }
  if(!files.find(f=>f.path==='index.html')||dirs.size>38)invalid();
  const parent=(path:string)=>path.slice(0,path.lastIndexOf('/')+1);
  if(list.some(e=>!dirs.has(parent(e.path))))invalid();
  for(const [folder,expected] of dirs){
    const children=list.filter(e=>parent(e.path)===folder);
    const name=(e:Entry)=>e.path+(e.type==='tree'?'/':'');
    if(!children.length)invalid();
    const encoded=children.sort((a,b)=>order(name(a),name(b))).map(e=>{
      const start=binary.encode(e.mode.replace(/^0/,'')+' '+e.path.slice(folder.length)+'\0');
      return [...start,...e.sha.match(/../g)!.map(b=>parseInt(b,16))];
    });
    if(await gitId('tree',new Uint8Array(encoded.flat()))!==expected)invalid();
  }
  return files.sort((a,b)=>order(a.path,b.path));
}

export async function packSnapshot(pin:Pin,treeSha:string,listing:unknown,load:(file:Entry)=>Promise<Uint8Array>){
  checkPin(pin);
  const items=await verifyTree(z.array(item).max(74).parse(listing),sha.parse(treeSha));
  const files:SavedFile[]=[];
  const source:Record<string,Uint8Array>=Object.create(null);
  // Small groups keep the operation below the Worker's simultaneous socket limit.
  for(let i=0;i<items.length;i+=4){
    const batch=items.slice(i,i+4);
    const bodies=await Promise.all(batch.map(load));
    for(const [j,data] of bodies.entries()){
      const current=batch[j];
      if(data.length!==current.size||await gitId('blob',data)!==current.sha)invalid();
      if(current.path==='index.html')homepage(data,pin.domain);
      source[current.path]=data;
      files.push({path:current.path,bytes:data.length,blob:current.sha,sha256:await digest(data)});
    }
  }
  const archive=zipSync(source,{level:0,mtime:new Date(1980,0,1)});
  return {archive,hash:await digest(archive),tree:treeSha,files,bytes:archive.byteLength};
}

export async function verifySnapshot(pin:Pin,saved:SavedTree,archive:Uint8Array){
  checkPin(pin);
  if(saved.sha!==pin.sha||archive.length!==saved.bytes||archive.length>4500000||await digest(archive)!==saved.hash)
    fail(409,'The stored ZIP no longer matches its receipt.');
  const seen=new Set<string>();
  let size=0;
  const data=unzipSync(archive,{filter:file=>{
    const name=file.name;
    if(seen.has(name)||!pathOK(name)||!fileTypes.test(name)||file.compression!==0||
       (size+=file.originalSize)>limit||file.size!==file.originalSize||file.originalSize!==saved.files.find(x=>x.path===name)?.bytes)invalid();
    seen.add(name);
    return true;
  }});
  if(!data['index.html']||seen.size!==saved.files.length||seen.size>36)invalid();
  for(const entry of saved.files){
    const part=data[entry.path];
    if(!part||await digest(part)!==entry.sha256||await gitId('blob',part)!==entry.blob)invalid();
  }
  homepage(data['index.html'],pin.domain);
  return data;
}

// A recovery reads the registered public commit, never the branch tip.
// GitHub responses cannot select the origin, supply credentials or redirect.
export async function fetchSnapshot(pin:Pin,fetcher:SiteFetcher){
  checkPin(pin);
  const api='https://api.github.com/repos/'+pin.repository+'/git/';
  const raw='https://raw.githubusercontent.com/'+pin.repository+'/'+pin.sha+'/public/';
  const request=async(url:string,accept:string)=>{
    const result=await fetcher(url,{method:'GET',redirect:'error',headers:{accept,'user-agent':'WebXNI-Studio/2.0'},
      signal:AbortSignal.timeout(12000)});
    if(result.status!==200||result.redirected||result.url&&result.url!==url){
      await result.body?.cancel();invalid();
    }
    return result;
  };
  const json=async(path:string)=>JSON.parse(await boundedText(await request(api+path,'application/vnd.github+json'),400000)) as unknown;
  const commit=z.object({sha,tree:z.object({sha})}).parse(await json('commits/'+pin.sha));
  if(commit.sha!==pin.sha)invalid();
  const root=tree.parse(await json('trees/'+commit.tree.sha));
  const dirs=root.tree.filter(e=>e.type==='tree'&&e.path==='public'&&e.mode==='040000');
  if(root.sha!==commit.tree.sha||dirs.length!==1)invalid();
  const contents=tree.parse(await json('trees/'+dirs[0].sha+'?recursive=1'));
  if(contents.sha!==dirs[0].sha)invalid();
  return packSnapshot(pin,contents.sha,contents.tree,async file=>{
    const result=await request(raw+file.path.split('/').map(encodeURIComponent).join('/'),'application/octet-stream');
    const reader=result.body?.getReader();
    if(!reader)throw new Error('Missing GitHub source');
    const bytes=new Uint8Array(file.size!);
    let offset=0;
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      if(value.length+offset>bytes.length){await reader.cancel();invalid();}
      bytes.set(value,offset);offset+=value.length;
    }
    if(offset!==bytes.length)invalid();
    return bytes;
  });
}
