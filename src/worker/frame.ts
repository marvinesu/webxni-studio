import {parse,parseFragment,serialize,defaultTreeAdapter as tree,type DefaultTreeAdapterMap} from 'parse5';
import {inScope,publicDomain} from './public-site';
import {fail} from './policy';

type Element=DefaultTreeAdapterMap['element'];
type Parent=DefaultTreeAdapterMap['parentNode'];
const ban=new Set(['script','base','template','iframe','frame','frameset','object','embed','applet','portal',
 'noscript','foreignobject','math','animate','animatecolor','animatemotion','animatetransform','set','audio','track']);
const drop=new Set(['nonce','ping','action','formaction','target','formtarget','srcdoc','srcset','imagesrcset','integrity','autofocus','autoplay','download','manifest','background']);

// Serve only as JSON to a sandboxed iframe. A second, restrictive CSP lives
// inside the document. No scripts, analytics, navigation or contact actions.
type Offline={entry:string;resolve:(path:string,style:boolean)=>string|null};
export function safeFrame(html:string,domain:string,origin:string,mediaFolder:string,assetRoot?:string,offline?:Offline){
  if(!publicDomain(domain))fail(403,'Website origin unavailable');
  const base='https://'+domain+'/';
  const doc=parse(html,{scriptingEnabled:false});
  const page=offline?new URL(offline.entry,base):base;
  let head:Element|undefined;
  const sanitize=(parent:Parent,depth:number)=>{
    if(depth>100)fail(422,'Preview markup is too deeply nested');
    for(const node of [...parent.childNodes]){
      if(!('tagName'in node)){
        if(node.nodeName==='#comment')tree.detachNode(node);
        continue;
      }
      const tag=node.tagName.toLowerCase();
      const attr=(name:string)=>node.attrs.find(a=>a.name.toLowerCase()===name)?.value;
      if(tag==='head')head=node;
      if(offline&&tag==='link'&&attr('rel')==='preload'&&attr('as')==='style'){
        node.attrs.find(a=>a.name==='rel')!.value='stylesheet';
      }
      if(ban.has(tag)||(tag==='meta'&&!attr('charset')&&attr('name')?.toLowerCase()!=='viewport')||
        (tag==='link'&&attr('rel')?.toLowerCase()!=='stylesheet')){
        tree.detachNode(node);continue;
      }
      node.attrs=node.attrs.filter(a=>{
        const name=a.name.toLowerCase();
        if(name.startsWith('on')||drop.has(name)||a.prefix)return false;
        if(!['src','href','poster','data','cite'].includes(name))return true;
        if(name==='href'&&tag!=='link')return false;
        if(!['img','source','video','link','image'].includes(tag))return false;
        try{
          const url=new URL(a.value,page);
          if(offline){
            if(!inScope(url,domain))return false;
            const value=offline.resolve(decodeURIComponent(url.pathname).slice(1),tag==='link');
            if(!value)return false;
            a.value=value;
            return true;
          }
          if(url.origin===origin&&url.pathname.startsWith(mediaFolder)&&/^[-a-f0-9]{36}\/content$/.test(url.pathname.slice(mediaFolder.length)))return true;
          if(!inScope(url,domain))return false;
          a.value=assetRoot?assetRoot+url.pathname.slice(1):url.href;
          return true;
        }catch{return false;}
      });
      // This adapter normally constructs the icon during hydration. Preserve
      // the collapsed mobile appearance without running client JavaScript.
      if(domain==='danielslockkey.com'&&tag==='button'&&attr('aria-controls')==='nav'&&attr('class')?.split(/\s+/).includes('menu')){
        const icon=parseFragment('<span class="hamburger-lines" aria-hidden="true"><i></i><i></i><i></i></span>');
        node.childNodes=[];tree.appendChild(node,icon.childNodes[0]);
        node.attrs.push({name:'aria-label',value:'Navigation menu'});
      }
      if(tag==='form'){node.tagName='div';node.nodeName='div';}
      if(['input','select','button','textarea'].includes(tag))node.attrs.push({name:'disabled',value:''});
      sanitize(node,depth+1);
    }
  };
  sanitize(doc,0);
  if(!head)fail(422,'Missing document head');
  const root=assetRoot??('https://'+domain+' https://www.'+domain);
  const policy=offline?"default-src 'none'; script-src 'none'; style-src 'unsafe-inline' data:; font-src data:; img-src data:; form-action 'none'; base-uri 'none'; connect-src 'none'; frame-src 'none'":
    "default-src 'none'; script-src 'none'; style-src 'unsafe-inline' "+root+"; font-src "+root+" data:; img-src "+root+' '+origin+mediaFolder+" data:; media-src "+root+' '+origin+mediaFolder+"; object-src 'none'; form-action 'none'; base-uri "+(assetRoot??base)+"; connect-src 'none'; frame-src 'none'";
  function add(name:string,attributes:Record<string,string>){
    const element=tree.createElement(name,'http://www.w3.org/1999/xhtml' as Element['namespaceURI'],
      Object.entries(attributes).map(([name,value])=>({name,value})));
    if(head!.childNodes[0])tree.insertBefore(head!,element,head!.childNodes[0]);else tree.appendChild(head!,element);
  }
  if(!offline)add('base',{href:assetRoot??base});
  add('meta',{name:'referrer',content:'no-referrer'});
  add('meta',{'http-equiv':'Content-Security-Policy',content:policy});
  return serialize(doc);
}
