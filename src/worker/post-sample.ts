import {parseFragment,type DefaultTreeAdapterMap} from 'parse5';
import {z} from 'zod';
import type {PostSample,WordPressPublic} from '../shared/public-posts';
import {boundedText,inScope,publicGet,robotsFor} from './public-site';
import {publicTaskPath} from './lab';
import {digest,fail} from './policy';
import type {SiteFetcher} from './site-onboarding';

const path='/wp-json/wp/v2/posts';
const limit=20,maximum=100;
const feed=z.array(z.unknown()).max(limit);
const item=z.object({
  id:z.number().int().positive().safe(),status:z.literal('publish'),link:z.string().max(2048),
  modified_gmt:z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/),
  title:z.object({rendered:z.string().max(8192)}),
  content:z.object({rendered:z.string().max(200000),protected:z.literal(false)})
});
const clean=(s:string)=>s.toLowerCase().normalize('NFKC').replace(/[^\p{Letter}\p{Number}]+/gu,' ').trim();
function plain(html:string){
  const bits:string[]=[];
  const walk=(n:DefaultTreeAdapterMap['parentNode'],depth:number)=>{
    if(depth>50)return;
    for(const child of n.childNodes){
      if('tagName'in child){
        if(!['style','script','noscript','svg','template','form'].includes(child.tagName)&&!child.attrs.some(a=>a.name==='hidden'))
          walk(child,depth+1);
      }else if('value'in child)bits.push(child.value);
    }
  };
  walk(parseFragment(html),0);
  return bits.join(' ').replace(/\s+/g,' ').trim();
}

// This reader uses only the public post collection. It never uses an
// application password, fetches the returned permalinks, or saves post HTML.
async function batch(fetcher:SiteFetcher,domain:string,robots:Awaited<ReturnType<typeof robotsFor>>,page:number){
  const endpoint=new URL(path,'https://'+domain);
  endpoint.search='?per_page='+limit+'&status=publish&orderby=date&order=desc&_fields=id,link,modified_gmt,status,title,content';
  if(page>1)endpoint.search+='&page='+page;
  const allowed=(p:string)=>p===endpoint.pathname+endpoint.search&&robots.allows(p);
  if(!allowed(endpoint.pathname+endpoint.search))fail(409,'The site excludes public post checks in robots.txt.');
  const {response,finalUrl}=await publicGet(fetcher,endpoint,domain,'application/json','page',allowed);
  if(!response.ok||!response.headers.get('content-type')?.toLowerCase().includes('application/json')||
      finalUrl.pathname!==path||finalUrl.search!==endpoint.search||finalUrl.hash){
    await response.body?.cancel();fail(502,'Unable to read the public WordPress post list.');
  }
  const raw=await boundedText(response,1_500_000);
  let input:unknown;
  try{input=JSON.parse(raw);}catch{fail(502,'The WordPress post list was incomplete.');}
  const parsed=feed.safeParse(input);
  if(!parsed.success)fail(502,'Unexpected response from the public WordPress post collection.');
  const header=response.headers.get('X-WP-Total')||'';
  const reportedTotal=/^\d{1,9}$/.test(header)&&Number(header)>=parsed.data.length?Number(header):null;
  return {reportedTotal,values:parsed.data,url:finalUrl.href};
}

export async function publicPosts(fetcher:SiteFetcher,domain:string):Promise<WordPressPublic>{
  const robots=await robotsFor(fetcher,domain);
  const first=await batch(fetcher,domain,robots,1);
  const {reportedTotal}=first;
  const pages=reportedTotal===null?1:Math.max(1,Math.ceil(Math.min(maximum,reportedTotal)/limit));
  const rows:PostSample[]=[];
  let returned=0;
  for(let page=1;page<=pages;page++){
    const result=page===1?first:await batch(fetcher,domain,robots,page);
    if(result.reportedTotal!==reportedTotal||page<pages&&result.values.length!==limit)
      fail(409,'The WordPress collection changed during the check. Try again.');
    returned+=result.values.length;
    for(const value of result.values){
      const post=item.safeParse(value);
      if(!post.success)continue;
      const {id,link,modified_gmt,title,content}=post.data;
      let url:URL;
      try{url=new URL(link);}catch{continue;}
      if(!inScope(url,domain)||url.search||url.hash||url.pathname==='/'||!publicTaskPath(url.pathname)||
        !robots.allows(url.pathname)||!Number.isFinite(Date.parse(modified_gmt+'Z'))||
        rows.some(r=>r.id===id))continue;
      const label=plain(title.rendered),body=clean(plain(content.rendered));
      const welcome=clean(label)==='hello world'&&body.includes('welcome to wordpress');
      const example=body.includes('lorem ipsum')&&body.includes('dolor sit amet');
      const words=body?body.split(' ').length:0;
      rows.push({id,path:url.pathname,title:label.slice(0,200),modified:modified_gmt+'Z',
        words,hash:await digest(body),placeholder:welcome?'welcome':example?'example':null,sameTitle:[],sameText:[],samePath:[]});
    }
  }
  if(reportedTotal!==null&&returned!==Math.min(reportedTotal,maximum))fail(409,'Incomplete public post list. Refresh after the site finishes updating.');
  for(const r of rows){
    const others=rows.filter(x=>x.id!==r.id);
    r.samePath=others.filter(x=>r.path===x.path).map(x=>x.id);
    const title=clean(r.title);
    if(title&&r.title.length<200)r.sameTitle=others.filter(x=>x.title.length<200&&clean(x.title)===title).map(x=>x.id);
    if(r.words>=20)r.sameText=others.filter(x=>x.hash===r.hash).map(x=>x.id);
  }
  return {domain,endpoint:first.url,checkedAt:new Date().toISOString(),reportedTotal,limit:maximum,pages,returned,excluded:returned-rows.length,rows};
}
