import {safeFrame} from './frame';
import {fail} from './policy';
import {inScope} from './public-site';

const images:Record<string,string>={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif'};
const decoder=new TextDecoder('utf-8',{fatal:true});
function dataUrl(type:string,bytes:Uint8Array){
  let binary='';
  for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return 'data:'+type+';base64,'+btoa(binary);
}

// No dependency on continued DNS ownership or a running site. Pass only a
// JSON string to a sandbox with no script, navigation or network grants.
export function recoveryFrame(domain:string,files:Record<string,Uint8Array>,entry:string){
  if(!Object.hasOwn(files,entry)||!entry.endsWith('.html'))fail(404,'Choose a saved page.');
  let budget=8_000_000;
  const account=(n:number)=>{
    budget-=n;
    if(budget<0)fail(413,'Download the ZIP to inspect this large page.');
  };
  const image=(path:string)=>{
    const ext=path.split('.').pop()?.toLowerCase()||'';
    if(!Object.hasOwn(images,ext)||!Object.hasOwn(files,path))return null;
    account(files[path].length);
    return dataUrl(images[ext],files[path]);
  };
  const css=(text:string,path:string)=>text.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")]*))\s*\)/gi,
    (_,double,single,plain)=>{
      let value:string|null=null;
      try{
        const url=new URL(double??single??plain,'https://'+domain+'/'+path);
        if(inScope(url,domain))value=decodeURIComponent(url.pathname).slice(1);
      }catch{ /* Ignore invalid URLs. */ }
      const resource=value&&image(value);
      return resource?'url("'+resource+'")':'none';
    });
  const resolve=(path:string,style:boolean)=>{
    if(!style)return image(path);
    if(!path.endsWith('.css')||!Object.hasOwn(files,path))return null;
    account(files[path].length);
    return dataUrl('text/css',new TextEncoder().encode(css(decoder.decode(files[path]),path)));
  };
  const html=safeFrame(decoder.decode(files[entry]),domain,'','',undefined,{entry,resolve});
  if(budget<0)fail(413,'Download the ZIP to inspect this large page.');
  return html.replace(/<style\b[^>]*>([^<]*)<\/style>/gi,(tag,text)=>tag.replace(text,()=>css(text,entry)));
}
