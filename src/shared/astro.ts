// Portable Astro adapter v1. This module also runs at build time in the site
// repository. Keep the contract version and the renderer identical on both sides.
import { parse, parseFragment, serialize, defaultTreeAdapter as adapter, type DefaultTreeAdapterMap } from 'parse5';
import { z } from 'zod';

export const publicPath = z.string().max(180).regex(/^\/(?:[a-z0-9][a-z0-9-]*\/)*$/)
  .refine(path => !/^\/(?:api|cdn-cgi|studio-media|assets|images|videos|admin|404)(?:\/|$)/.test(path));
const short = z.string().trim().min(1).max(200);
const plain = z.string().trim().max(6000);
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const safeLink = z.string().trim().max(600).refine(value => {
  if (/[\\\u0000-\u001f\u007f\s]/.test(value)) return false;
  if (/^\/(?!\/)|^#[a-z0-9_-]+$/i.test(value) || /^tel:\+?[\d-]{7,20}$/.test(value)) return true;
  if (!value.startsWith('https://')) return false;
  try { const u = new URL(value); return !u.username && !u.password && !u.port; } catch { return false; }
});
const mediaRef = z.string().max(450).regex(/^(?:asset:[a-f0-9-]{36}|\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:jpe?g|webp|avif|png|gif|webm|mp4))$/i)
  .refine(value => !value.includes('..'));
const picture = z.object({ src:mediaRef, alt:short }).strict();
const link = z.object({ label:short, href:safeLink }).strict();
const base = z.object({id,heading:short,body:plain}).strict();
export const section = z.discriminatedUnion('type', [
  z.object({type:z.literal('original'),id,heading:z.string().max(260),body:plain}).strict(),
  base.extend({type:z.literal('text')}),
  base.extend({type:z.literal('cta'),link}),
  base.extend({type:z.literal('image'),image:picture}),
  base.extend({type:z.literal('video'),src:mediaRef}),
  base.extend({type:z.literal('gallery'),images:z.array(picture).min(1).max(18)}),
  base.extend({type:z.literal('services'),items:z.array(link).min(1).max(20)}),
  base.extend({type:z.literal('location'),link}),
  base.extend({type:z.literal('form')}),
  base.extend({type:z.literal('event'),date:z.iso.date(),link}),
]);
export const pageSchema = z.object({
  schema:z.literal(1),path:publicPath,kind:z.enum(['existing','new','article']),
  title:z.string().trim().min(1).max(160), description:z.string().trim().max(320), headline:short,
  intro:z.string().trim().max(1500),hero:picture.nullable(),navigation:z.array(link).max(14),
  sections:z.array(section).max(42), sources:z.array(z.url({protocol:/^https$/}).max(1000).refine(value=>{const u=new URL(value);return !u.username&&!u.password&&!u.port;})).max(15),
}).strict().refine(p => new Set(p.sections.map(s => s.id)).size === p.sections.length, 'Repeated section')
  .refine(p => p.kind !== 'article' || (p.sources.length > 0 && p.path.startsWith('/blog/')), 'Articles require sources')
  .refine(p => p.kind === 'existing' || (p.path !== '/' && !p.sections.some(s => s.type === 'original')));
export type PageData = z.infer<typeof pageSchema>;
export type SectionData = PageData['sections'][number];
export type Photo = z.infer<typeof picture>;
export type LinkData = z.infer<typeof link>;

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];
type Parent = DefaultTreeAdapterMap['parentNode'];
const isElement = (n:Node): n is Element => 'tagName' in n;
const attr = (e:Element, name:string) => e.attrs.find(a => a.name === name)?.value ?? '';
function set(e:Element, name:string, value:string) {
  const a=e.attrs.find(a=>a.name===name);
  if (a) a.value=value; else e.attrs.push({name,value});
}
function all(root:Parent, predicate:(e:Element)=>boolean, results:Element[]=[]):Element[] {
  for(const n of root.childNodes) if(isElement(n)) {
    if(predicate(n)) results.push(n);
    all(n,predicate,results);
  }
  return results;
}
const tag = (root:Parent, name:string) => all(root,e=>e.tagName === name)[0] as Element | undefined;
const byClass = (root:Parent, name:string) => all(root,e=>attr(e,'class').split(/\s+/).includes(name))[0] as Element | undefined;
const text = (el?:Parent):string => el?.childNodes.map(c => 'value' in c ? c.value : isElement(c) ? c.tagName === 'br' ? '\n' : text(c) : '').join('').trim() ?? '';
function replaceText(e:Element|undefined, value:string) {
  if(!e || text(e)===value) return;
  e.childNodes=[];
  adapter.insertText(e,value);
}
const escape = (s:string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;');
function fragment(s:string) {
  return parseFragment(s).childNodes.filter(isElement);
}
function model(html:string) {
  const doc=parse(html);
  const main=tag(doc,'main'), head=tag(doc,'head');
  const nav=all(doc,e=>e.tagName === 'nav' && attr(e,'id')==='nav')[0];
  if (!head || !main || !nav) throw Error('This page does not match the reviewed Astro layout');
  const headline=tag(main,'h1');
  if(!headline) throw Error('This page has no editable heading');
  const intro=byClass(main,'lede');
  const banner=byClass(main,'banner-photo');
  const hero=banner ? tag(banner,'img') : all(main,e=>e.tagName==='img'&&attr(e,'data-studio-hero')==='true')[0];
  const content=main.childNodes.filter(isElement).filter(e=>!['script','style','link','template'].includes(e.tagName));
  const top=content.find(e=>e===headline || all(e,n=>n===headline).length);
  if(!top) throw Error('Missing primary section');
  const originals = new Map<string,{element:Element; heading?:Element; body?:Element}>();
  const sections:SectionData[]=[];
  for (const [i,element] of content.entries()) {
    if(element===top||attr(element,'data-studio-references')==='true') continue;
    const custom=attr(element,'data-studio-block');
    if(custom) {
      const block=section.parse(JSON.parse(custom));
      if(block.type==='original') throw Error('Invalid original section');
      sections.push(block);
      continue;
    }
    const id=attr(element,'data-studio-native') || 'native-'+i;
    const simple=(e?:Element) => e && !e.childNodes.some(isElement) ? e : undefined;
    const heading=simple(tag(element,'h2'));
    const body=simple(all(element,e=>e.tagName==='p' && !attr(e,'class').includes('kicker'))[0]);
    originals.set(id,{element,heading,body});
    sections.push({id,type:'original',heading:text(heading),body:text(body)});
  }
  const navLinks=all(nav,e=>e.tagName==='a' && !attr(e,'href').startsWith('tel:'));
  const metas=all(head,e=>e.tagName==='meta');
  return {doc,head,main,headline,intro,hero,nav,navLinks,metas,content,top,originals,sections};
}
export function editableFields(html:string) {
  const m=model(html);
  return {intro:!!m.intro&&!m.intro.childNodes.some(isElement),hero:!!m.hero,
    originals:Object.fromEntries([...m.originals].map(([id,item])=>[id,{heading:!!item.heading,body:!!item.body}]))};
}
export function readPage(html:string,path:string):PageData {
  const m=model(html);
  const desc=m.metas.find(e=>attr(e,'name')==='description');
  const mode=attr(m.main,'data-studio-kind') || 'existing';
  return pageSchema.parse({
    schema:1,path,kind:mode,title:text(tag(m.head,'title')),description:desc ? attr(desc,'content') : '',
    headline:text(m.headline),intro:text(m.intro),
    hero:m.hero ? {src:attr(m.hero,'src'),alt:attr(m.hero,'alt')} : null,
    navigation:m.navLinks.map(a=>({label:text(a),href:attr(a,'href')})),sections:m.sections,
    sources:JSON.parse(attr(m.main,'data-studio-sources') || '[]'),
  });
}

export function assetIds(page:PageData) {
  const ids = new Map<string,'image'|'video'>();
  const add = (src:string, kind:'image'|'video') => {
    if(!src.startsWith('asset:')) {
      if (/\.(webm|mp4)$/i.test(src) !== (kind === 'video')) throw Error('Media format mismatch');
      return;
    }
    const id=src.slice(6);
    if(ids.has(id) && ids.get(id)!==kind) throw Error('Conflicting media references');
    ids.set(id,kind);
  };
  if(page.hero) add(page.hero.src,'image');
  for(const s of page.sections) {
    if(s.type==='image') add(s.image.src,'image');
    if(s.type==='video') add(s.src,'video');
    if(s.type==='gallery') s.images.forEach(p=>add(p.src,'image'));
  }
  return ids;
}

export function resolveAssets(page: PageData, resolve: (id:string) => string) {
  const copy=structuredClone(page);
  const rewrite=(src:string)=>src.startsWith('asset:') ? resolve(src.slice(6)) : src;
  const photo=(p:Photo)=>{p.src=rewrite(p.src);};
  if(copy.hero) photo(copy.hero);
  for(const s of copy.sections) {
    if(s.type==='image') photo(s.image);
    if(s.type==='video') s.src=rewrite(s.src);
    if(s.type==='gallery') s.images.forEach(photo);
  }
  return copy;
}

export function blockMarkup(s:Exclude<SectionData,{type:'original'}>) {
  const image = (p:Photo) => `<img loading="lazy" src="${escape(p.src)}" alt="${escape(p.alt)}">`;
  const link = (a: LinkData) => `<a class="outline" href="${escape(a.href)}">${escape(a.label)}</a>`;
  let widget='';
  switch(s.type) {
    case 'image': widget=image(s.image); break;
    case 'video': widget=`<video controls playsinline preload="metadata" aria-label="${escape(s.heading)}" src="${escape(s.src)}"></video>`; break;
    case 'gallery': widget=`<div class="studio-gallery">${s.images.map(image).join('')}</div>`; break;
    case 'services': widget=`<div class="studio-links">${s.items.map(link).join('')}</div>`; break;
    case 'cta': case 'location': widget=link(s.link); break;
    case 'form': widget=link({href:'/contact/#request',label:'Request service'}); break;
    case 'event': widget=`<time datetime="${s.date}">${s.date}</time> ${link(s.link)}`; break;
  }
  return `<section class="section shell studio-block" data-studio-block="${escape(JSON.stringify(s))}"><h2>${escape(s.heading)}</h2>${s.body.split(/\n\n+/).filter(Boolean).map(p=>`<p>${escape(p)}</p>`).join('')}${widget}</section>`;
}
const blockStyles = `<style data-studio-style>.studio-block :is(img,video){display:block;max-width:100%;max-height:75vh;object-fit:contain;margin:1rem 0;border-radius:1rem}.studio-block p{max-width:72ch;white-space:pre-line;line-height:1.7}.studio-gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(250px,100%),1fr));gap:1rem}.studio-gallery img{width:100%;height:100%;max-height:400px;object-fit:cover;margin:0}.studio-links{display:flex;gap:1rem;flex-wrap:wrap}.studio-block h2{margin-bottom:1rem}.studio-block .outline{margin-top:1rem}</style>`;

export function renderPage(html:string, input:PageData, domain:string, previewAssets?:Map<string,string>) {
  const page=pageSchema.parse(input);
  const refs=assetIds(page);
  if (refs.size && !previewAssets) throw Error('Unresolved private assets cannot be published');
  const p=resolveAssets(page,id=>{
    const ref=previewAssets?.get(id); if(!ref) throw Error('Unknown asset'); return ref;
  });
  const m=model(html);
  const {main,head,top,originals,nav,navLinks}=m;
  const canonical=`https://${domain}${p.path}`;
  replaceText(tag(head,'title'),p.title);
  for(const meta of m.metas) {
    const prop=attr(meta,'property') || attr(meta,'name');
    if(['og:title','twitter:title'].includes(prop)) set(meta,'content',p.title);
    if(['description','og:description','twitter:description'].includes(prop)) set(meta,'content',p.description);
    if(prop==='og:url') set(meta,'content',canonical);
    if(prop==='og:image' && p.hero) set(meta,'content',new URL(p.hero.src,canonical).href);
  }
  if(!m.metas.some(e=>attr(e,'name')==='description')) adapter.appendChild(head,fragment(`<meta name="description" content="${escape(p.description)}">`)[0]);
  for(const link of all(head,e=>e.tagName==='link' && attr(e,'rel')==='canonical')) set(link,'href',canonical);
  if(JSON.stringify(navLinks.map(a=>({label:text(a),href:attr(a,'href')})))!==JSON.stringify(p.navigation)) {
    const prototype=navLinks[0], phone=all(nav,e=>e.tagName==='a' && attr(e,'href').startsWith('tel:'))[0];
    navLinks.forEach(a=>adapter.detachNode(a));
    for(const link of p.navigation) {
      const a=fragment(`<a href="${escape(link.href)}">${escape(link.label)}</a>`)[0];
      for(const att of prototype?.attrs ?? []) if(att.name.startsWith('data-astro-')) set(a,att.name,att.value);
      if(phone?.parentNode===nav) adapter.insertBefore(nav,a,phone); else adapter.appendChild(nav,a);
    }
  }
  set(main,'data-studio-kind',p.kind);
  set(main,'data-studio-sources',JSON.stringify(p.sources));
  if(p.kind==='existing') {
    replaceText(m.headline,p.headline);
    if (m.intro && text(m.intro)!==p.intro && m.intro.childNodes.some(isElement)) throw Error('This introduction contains linked content and requires a code review');
    if (!m.intro && p.intro) throw Error('This layout has no introduction slot');
    replaceText(m.intro,p.intro);
    if(p.hero && m.hero) {
      if(attr(m.hero,'src')!==p.hero.src) m.hero.attrs=m.hero.attrs.filter(a=>!['srcset','sizes'].includes(a.name));
      set(m.hero,'src',p.hero.src);set(m.hero,'alt',p.hero.alt);
    } else if(Boolean(p.hero)!==Boolean(m.hero)) throw Error('Incompatible hero image slot');
    for(const el of m.content) if(el!==top) adapter.detachNode(el);
  } else {
    main.childNodes=[];
    for(const script of all(head,e=>e.tagName==='script' && attr(e,'type')==='application/ld+json')) adapter.detachNode(script);
    const schema=fragment('<script type="application/ld+json"></script>')[0];
    adapter.insertText(schema,JSON.stringify({'@context':'https://schema.org','@type':p.kind==='article'?'Article':'WebPage',url:canonical,headline:p.headline,description:p.description}).replaceAll('<','\\u003c'));
    adapter.appendChild(head,schema);
    const hero=p.hero?`<img data-studio-hero="true" src="${escape(p.hero.src)}" alt="${escape(p.hero.alt)}">`:'';
    adapter.appendChild(main,fragment(`<section class="page-hero studio-block"><div class="shell"><h1>${escape(p.headline)}</h1><p class="lede">${escape(p.intro)}</p>${hero}</div></section>`)[0]);
  }
  for(const s of p.sections) {
    if(s.type==='original') {
      const original=originals.get(s.id);
      if(!original || (!original.heading && s.heading) || (!original.body && s.body)) throw Error('Original section has changed. Re-import the page.');
      set(original.element,'data-studio-native',s.id);
      replaceText(original.heading,s.heading); replaceText(original.body,s.body);
      adapter.appendChild(main,original.element);
    } else {
      adapter.appendChild(main,fragment(blockMarkup(s))[0]);
    }
  }
  if(p.kind==='article'&&p.sources.length) {
    const references=p.sources.map(url=>'<li><a href="'+escape(url)+'" rel="noopener noreferrer">'+escape(url)+'</a></li>').join('');
    adapter.appendChild(main,fragment('<section class="section shell studio-block" data-studio-references="true"><h2>Sources</h2><ol style="overflow-wrap:anywhere">'+references+'</ol></section>')[0]);
  }
  if(!all(head,e=>e.tagName==='style'  && e.attrs.some(a=>a.name==='data-studio-style')).length)
    adapter.appendChild(head,fragment(blockStyles)[0]);
  return serialize(m.doc);
}
