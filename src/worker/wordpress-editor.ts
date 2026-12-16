import {parseFragment, type DefaultTreeAdapterMap} from 'parse5';
import {pageSchema,publicPath,blockMarkup,type PageData} from '../shared/astro';
import {fail,digest} from './policy';
import {type WPRecord} from './wordpress';
type Parent=DefaultTreeAdapterMap['parentNode'];
type Span={id:string;field:'heading'|'body';start:number;end:number;content:string};
const escape=(v:string)=>v.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

// Edit only literal text inside ordinary paragraphs and headings. Preserve all
// remaining bytes, including Gutenberg delimiters, attributes and plugin data.
function fields(source:string) {
  const spans:Span[]=[];
  const visit=(parent:Parent,n:number)=>{
    if(n>90)fail(422,'Complex WordPress template. Use the native editor.');
    for(const node of parent.childNodes){
      if(!('tagName'in node)||['script','style','pre','code','template','svg','noscript','iframe'].includes(node.tagName))continue;
      if(/^(h[2-5]|p)$/.test(node.tagName)&&node.childNodes.length===1){
        const text=node.childNodes[0];
        if('value'in text&&text.sourceCodeLocation&&text.value.trim()&&!/[\[\]{}]/.test(text.value)&&
          text.value.length<=(node.tagName==='p'?5900:245)&&spans.length<35){
          spans.push({id:'wp-'+spans.length,field:node.tagName==='p'?'body':'heading',start:text.sourceCodeLocation.startOffset,
            end:text.sourceCodeLocation.endOffset,content:text.value});
        }
      }else visit(node,n+1);
    }
  };
  visit(parseFragment(source,{sourceCodeLocationInfo:true}),0);
  return spans;
}
export type WpOrigin={postId:number;type:'pages'|'posts';originalTitle:string;slug:string;sourceStatus:string;modified:string;path:string;excerpt:string};
export function wpFrom(post:WPRecord,type:'pages'|'posts'){
  if(!post.content?.raw||!post.title.raw)fail(422,'This page uses a builder or has no editable body. Use the WordPress editor.');
  const url=new URL(post.link);
  const path=post.status==='draft'?'/wp-draft-'+post.id+'/':url.pathname;
  if(!publicPath.safeParse(path).success||url.search&&post.status==='publish')fail(422,'This permalink must be edited in WordPress.');
  const source=post.content.raw;
  if(new TextEncoder().encode(source).length>400000)fail(413,'Use the native editor for large WordPress documents.');
  const spans=fields(source);
  if(!spans.length)fail(422,'No simple paragraphs are available in this builder. Use the native WordPress editor.');
  const origin:WpOrigin={postId:post.id,type,originalTitle:post.title.raw,slug:post.slug,sourceStatus:post.status,modified:post.modified_gmt,path,excerpt:post.excerpt?.raw??''};
  const page=pageSchema.parse({schema:1,path,kind:'existing',title:origin.originalTitle,headline:origin.originalTitle,description:origin.excerpt.slice(0,320),
    intro:'',hero:null,navigation:[],sources:[],sections:spans.map(s=>({type:'original',id:s.id,body:'',heading:'',[s.field]:s.content}))});
  return {origin,page,source};
}
export const wpHash=(post:WPRecord)=>digest(JSON.stringify([post.id,post.modified_gmt,post.content?.raw,post.title.raw,post.excerpt?.raw,post.slug,post.status,
  post.link,post.template,post.featured_media,post.type,post.permalink_template,post.generated_slug]));
export function wpMarkup(source:string,page:PageData){
  if(/[<>\[\]]/.test(page.title+page.description)||/[\[\]]/.test(page.intro)||page.sources.some(x=>/[\[\]]/.test(x)))
    fail(422,'Use plain text and URLs without shortcodes for WordPress.');
  if(page.hero||page.navigation.length||page.title!==page.headline)fail(422,'This WordPress layout supports page title, excerpt and content only.');
  const spans=fields(source);
  const original=page.sections.filter(s=>s.type==='original');
  if(original.length!==spans.length||page.sections.slice(0,spans.length).some((s,i)=>s.id!==spans[i].id||s.type!=='original'))
    fail(422,'Existing WordPress sections keep their original positions.');
  let html=source;
  for(const [i,span]of [...spans.entries()].reverse()){
    const item=original[i];
    if(item[span.field==='heading'?'body':'heading']||!item[span.field].trim())fail(422,'Unsupported WordPress text change');
    if(span.content!==item[span.field]){
      if(/[\[\]]/.test(item[span.field]))fail(422,'Use WordPress to add shortcodes.');
      html=html.slice(0,span.start)+escape(item[span.field])+html.slice(span.end);
    }
  }
  if(page.kind!=='existing'&&page.intro)html+='<p>'+escape(page.intro)+'</p>';
  const extra=page.sections.filter(s=>s.type!=='original');
  for(const section of extra){
    if(section.type==='form'||/[\[\]]/.test(JSON.stringify({...section,items:undefined,images:undefined})))fail(422,'Unsupported WordPress block');
    const markup=blockMarkup(section).replace(/ data-studio-block="[^"]*"/,'');
    if(/[\[\]]/.test(markup))fail(422,'Use WordPress for shortcodes.');
    html+='\n<!-- wp:html -->\n'+markup+'\n<!-- /wp:html -->';
  }
  if(page.kind==='article')html+='<h2>Sources</h2><ul>'+page.sources.map(s=>'<li><a href="'+escape(s)+'">'+escape(s)+'</a></li>').join('')+'</ul>';
  return html;
}
export function wpPreview(page:PageData,html:string){
  return '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font:18px/1.7 system-ui;color:#17292e}main{max-width:740px;margin:40px auto;padding:0 24px;overflow-wrap:anywhere}img,video{max-width:100%;height:auto}h1,h2{line-height:1.17}</style></head><body><main><h1>'+escape(page.title)+'</h1>'+html+'</main></body></html>';
}
