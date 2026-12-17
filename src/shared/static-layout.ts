import {parse,type DefaultTreeAdapterMap} from 'parse5';
import {assetIds,blockMarkup,pageSchema,resolveAssets,safeLink,type PageData,type SectionData} from './astro';

// Static HTML snapshots are edited by offset. No-op edits are byte-identical.
// Native scripts, forms, attributes and unknown template components survive.
type Element=DefaultTreeAdapterMap['element'];
type Parent=DefaultTreeAdapterMap['parentNode'];
type TextNode=DefaultTreeAdapterMap['textNode'];
type Edit={start:number;end:number;value:string};
type Native={id:string;heading?:TextNode;body?:TextNode};
const attr=(e:Element|undefined,name:string)=>e?.attrs.find(a=>a.name===name)?.value??'';
const text=(n?:TextNode)=>n?.value.trim()??'';
const ignored=new Set(['noscript','script','style','template','pre','code','form','button','dialog','select','iframe','math','svg','textarea','option','astro-island']);
const esc=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function elements(root:Parent,limit=30000){
  const result:Element[]=[];
  function visit(parent:Parent,n:number){
    if(n>95||result.length>limit)throw Error('Template too complex');
    for(const node of parent.childNodes){
      if(!('tagName'in node)||ignored.has(node.tagName)||node.attrs.some(a=>a.name==='hidden')||attr(node,'aria-hidden')==='true')continue;
      if(node.sourceCodeLocation?.startTag)result.push(node);
      visit(node,n+1);
    }
  }
  visit(root,0);
  return result;
}
function literal(el:Element|undefined,max:number){
  if(!el?.sourceCodeLocation?.endTag||el.childNodes.length!==1)return;
  const n=el.childNodes[0];
  if('value'in n&&text(n)&&n.sourceCodeLocation&&text(n).length<=max)return n;
}
function headingParts(el:Element){
  const result:TextNode[]=[];
  function visit(node:Element){
    for(const child of node.childNodes){
      if('value'in child&&text(child)&&child.sourceCodeLocation)result.push(child);
      else if('tagName'in child){
        if(!['br','wbr','em','span','strong','i','b','small','mark','u','sup','sub'].includes(child.tagName))
          throw Error('Interactive heading');
        if(!child.attrs.some(a=>a.name==='hidden')&&attr(child,'aria-hidden')!=='true')visit(child);
      }
    }
  }
  visit(el);
  if(!result.length||result.length>12)throw Error('Complex main heading');
  return result;
}
function model(html:string,path:string){
  const doc=parse(html,{sourceCodeLocationInfo:true});
  const all=elements(doc);
  const find=(name:string)=>all.find(x=>x.tagName===name);
  const head=find('head'),body=find('body'),main=find('main'),title=literal(find('title'),160);
  if(!head?.sourceCodeLocation?.endTag||!body?.sourceCodeLocation?.endTag||!title||
    all.filter(e=>e.tagName==='main').length>1||all.some(e=>e.tagName==='base'))throw Error('Expected a static HTML document');
  const root=main||body,inside=elements(root);
  const headline=inside.filter(x=>x.tagName==='h1');
  if(headline.length!==1||!root.sourceCodeLocation?.endTag)throw Error('Missing or duplicated heading');
  const parts=headingParts(headline[0]);
  const nav=all.filter(e=>e.tagName==='nav').map(n=>elements(n).filter(e=>e.tagName==='a'&&literal(e,200)
    &&safeLink.safeParse(attr(e,'href')).success&&!attr(e,'href').startsWith('tel:')&&!attr(e,'onclick')))
    .sort((a,b)=>b.length-a.length)[0]?.slice(0,14)??[];
  const eligible=inside.slice(inside.indexOf(headline[0])+1).filter(e=>!e.attrs.some(a=>a.name.startsWith('on')));
  const native:Native[]=[];
  let intro:TextNode|undefined;
  for(const e of eligible){
    if(native.length>=32)break;
    if(['p','h2','h3','h4'].includes(e.tagName)){
      const isBody=e.tagName==='p';
      const node=literal(e,isBody?5700:250);
      if(!node||!text(node)||text(node).length<2)continue;
      if(isBody&&!intro&&!native.length&&text(node).length<=1500){intro=node;continue;}
      const previous=native.at(-1);
      if(isBody&&previous&&!previous.body)previous.body=node;
      else native.push({id:'copy-'+native.length,[isBody?'body':'heading']:node});
    }
  }
  const image=inside.find(e=>e.tagName==='img'&&/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:jpe?g|png|webp|gif|avif)$/i.test(attr(e,'src'))
    &&!attr(e,'src').includes('..')&&!/icon|logo|badge|sprite/i.test(attr(e,'src'))&&attr(e,'alt').trim()&&attr(e,'alt').length<=200);
  const metas=all.filter(e=>e.tagName==='meta');
  const page=pageSchema.parse({schema:1,kind:'existing',path,title:text(title),
    headline:parts.map(text).join(' '),intro:text(intro),
    description:attr(metas.find(e=>attr(e,'name').toLowerCase()==='description'),'content'),
    navigation:nav.map(e=>({label:text(literal(e,200)),href:attr(e,'href')})),sources:[],
    hero:image?{src:attr(image,'src'),alt:attr(image,'alt')}:null,
    sections:native.map(s=>({type:'original',id:s.id,heading:text(s.heading),body:text(s.body)}))});
  return {page,all,head,root,main,title,parts,nav,native,intro,image,metas};
}
export const readStatic=(html:string,path:string)=>model(html,path).page;
export function staticFields(html:string){
  const {native,image,intro,main,parts}=model(html,'/');
  return {intro:!!intro,hero:!!image,canCreate:!!main,headingParts:parts.length,fixedNavigation:true,
    originals:Object.fromEntries(native.map(n=>[n.id,{heading:!!n.heading,body:!!n.body}]))};
}
const bodyFor=(block:Exclude<SectionData,{type:'original'}>)=>{
  if(block.type==='form')throw Error('Native form handler required');
  return blockMarkup(block).replace(/ data-studio-block="[^"]*"/,'');
};
function additions(page:PageData){
  const blocks=page.sections.filter(s=>s.type!=='original').map(bodyFor).join('\n');
  const sources=page.kind==='article'?'<h2>Sources</h2><ul>'+page.sources.map(u=>'<li><a href="'+esc(u)+'">'+esc(u)+'</a></li>').join('')+'</ul>':'';
  if(!blocks&&!sources)return '';
  return '<div data-webxni-sections style="max-width:76rem;margin:auto;padding:1.5rem;overflow-wrap:anywhere">'+
    '<style>[data-webxni-sections] section{margin:2em auto}[data-webxni-sections] :is(img,video){display:block;max-width:100%;height:auto;margin-block:1.25rem}</style>'+
    blocks+sources+'</div>';
}

// Keep split headings in the original emphasis and line-break elements.
function distribute(value:string,parts:TextNode[]){
  const words=value.split(/\s+/);
  if(words.length<parts.length)throw Error('Retain enough words for the styled heading');
  const total=parts.reduce((n,p)=>n+text(p).split(/\s+/).length,0);
  let taken=0,weight=0;
  return parts.map((part,i)=>{
    weight+=text(part).split(/\s+/).length;
    const end=Math.max(taken+1,Math.min(Math.round(words.length*weight/total),words.length-parts.length+i+1));
    const result=words.slice(taken,end).join(' ');taken=end;
    return result+(i<parts.length-1?' ':'');
  });
}
export function renderStatic(html:string,input:PageData,domain:string,assets?:Map<string,string>){
  const clean=pageSchema.parse(input);
  if(assetIds(clean).size&&!assets)throw Error('Private media unresolved');
  const p=resolveAssets(clean,id=>{const url=assets?.get(id);if(!url)throw Error('Unknown file');return url;});
  const m=model(html,p.path),old=m.page;
  const edits:Edit[]=[];
  const replace=(el:{startOffset:number;endOffset:number},value:string)=>edits.push({start:el.startOffset,end:el.endOffset,value});
  const insert=(at:number,value:string)=>edits.push({start:at,end:at,value});
  const copy=(n:TextNode|undefined,value:string)=>{
    if(text(n)===value)return;
    if(!n?.sourceCodeLocation||!value.trim())throw Error('Fixed text slot');
    const padding=[n.value.match(/^\s*/)?.[0],n.value.match(/\s*$/)?.[0]];
    replace(n.sourceCodeLocation,padding[0]+esc(value)+padding[1]);
  };
  const set=(node:Element,key:string,value:string|null)=>{
    if(attr(node,key)===value)return;
    const loc=node.sourceCodeLocation!,position=loc.attrs?.[key];
    const pair=key+'="'+esc(value||'')+'"';
    if(position)replace(position,value===null?'':pair);
    else if(value!==null){
      const end=loc.startTag!.endOffset;
      insert(end-(html[end-2]==='/'?2:1),' '+pair);
    }
  };
  const isNew=p.kind!=='existing';
  copy(m.title,p.title);
  const canonical='https://'+domain+p.path;
  for(const tag of m.metas){
    const prop=(attr(tag,'name')||attr(tag,'property')).toLowerCase();
    if(['og:title','twitter:title'].includes(prop)&&(isNew||p.title!==old.title))set(tag,'content',p.title);
    if(['description','og:description','twitter:description'].includes(prop)&&(isNew||p.description!==old.description))set(tag,'content',p.description);
    if(prop==='og:url'&&isNew)set(tag,'content',canonical);
  }
  if(!m.metas.some(e=>attr(e,'name').toLowerCase()==='description')&&p.description)
    insert(m.head.sourceCodeLocation!.endTag!.startOffset,'<meta name="description" content="'+esc(p.description)+'">');
  if(p.navigation.length!==m.nav.length)throw Error('Preserve the original menu');
  p.navigation.forEach(({label,href},i)=>{
    const link=m.nav[i],original=old.navigation[i];
    if(label!==original.label&&attr(link,'aria-label')===original.label)set(link,'aria-label',label);
    copy(literal(link,200),label);set(link,'href',href);
  });
  const area=m.root.sourceCodeLocation!;
  const appended=additions(p);
  if(isNew){
    if(!m.main)throw Error('No reusable layout for new pages');
    const link=m.all.find(el=>el.tagName==='link'&&attr(el,'rel')==='canonical');
    if(link)set(link,'href',canonical);
    else insert(m.head.sourceCodeLocation!.endTag!.startOffset,'<link rel="canonical" href="'+esc(canonical)+'">');
    const image=p.hero?'<img src="'+esc(p.hero.src)+'" alt="'+esc(p.hero.alt)+'" style="display:block;max-width:100%;height:auto">':'';
    edits.push({start:area.startTag!.endOffset,end:area.endTag!.startOffset,
      value:'<article style="max-width:76rem;padding:clamp(2rem,7vw,7rem) 1.5rem;margin:auto"><h1>'+esc(p.headline)+'</h1>'+
        image+(p.intro?'<p>'+esc(p.intro)+'</p>':'')+appended+'</article>'});
  }else{
    if(p.sources.length)throw Error('Only new articles support citations here');
    if(p.headline!==old.headline){
      const pieces=distribute(p.headline,m.parts);
      m.parts.forEach((n,i)=>copy(n,pieces[i]));
    }
    copy(m.intro,p.intro);
    if(!!p.hero!==!!m.image)throw Error('Keep the original image slot');
    if(p.hero&&m.image){
      set(m.image,'alt',p.hero.alt);
      if(p.hero.src!==old.hero?.src){
        set(m.image,'src',p.hero.src);
        for(const name of ['srcset','sizes','data-src','data-srcset'])set(m.image,name,null);
        const parent=m.image.parentNode;
        if(parent&&'tagName'in parent&&parent.tagName==='picture'){
          for(const source of elements(parent).filter(n=>n.tagName==='source'))replace(source.sourceCodeLocation!,'');
        }
      }
    }
    const keep=p.sections.filter(s=>s.type==='original');
    if(keep.length!==m.native.length)throw Error('Missing original section');
    m.native.forEach((item,i)=>{
      const section=p.sections[i];
      if(section.type!=='original'||section.id!==item.id)throw Error('Original sections keep their positions');
      copy(item.heading,section.heading);copy(item.body,section.body);
    });
    if(appended)insert(area.endTag!.startOffset,appended);
  }
  let end=html.length;
  const chunks:string[]=[];
  for(const e of edits.sort((a,b)=>b.start-a.start||b.end-a.end)){
    if(e.end>end||e.start<0||e.start>e.end)throw Error('Overlapping edits');
    chunks.push(html.slice(e.end,end),e.value);end=e.start;
  }
  chunks.push(html.slice(0,end));
  return chunks.reverse().join('');
}

export function checkStatic(html:string,path:string,host:string){
  const source=readStatic(html,path);
  if(renderStatic(html,source,host)!==html)throw Error('Failed lossless round trip');
  const test=structuredClone(source);
  test.title='Sample layout review';
  test.description='Fictitious metadata for a local layout test.';
  test.headline='Verify text across this example website heading and keep every styled word in place';
  if(test.hero)test.hero={src:'/studio-media/fixture.png',alt:'Sample image'};
  if(test.navigation.length)test.navigation[0]={href:'/example/',label:'Example'};
  const block=test.sections.find(x=>x.body);
  if(block)block.body='Simple copy test';
  const output=renderStatic(html,test,host);
  const read=readStatic(output,path);
  if(read.title!==test.title||read.description!==test.description||read.headline.replace(/\s+/g,' ')!==test.headline||
    test.hero&&read.hero?.src!==test.hero.src||block&&!read.sections.some(x=>x.body===block.body)
    ||test.navigation.length&&read.navigation[0]?.href!=='/example/')throw Error('Failed field verification');
  const fields=staticFields(html);
  return {canCreate:fields.canCreate,hero:fields.hero,headingParts:fields.headingParts,links:source.navigation.length,
    fields:source.sections.length,lossless:true};
}
