import {z} from 'zod';
import {postCounts,postFlag,type PostSample,type WordPressPublic,type WordPressCheck} from '../shared/public-posts';
import {publicPosts} from './post-sample';
import {audit,digest,fail,rate,readBody,requireAccess,respond} from './policy';
import {network,type Site,type SiteContext} from './sites';
import {publicTaskPath} from './lab';

const op=z.discriminatedUnion('action',[
  z.object({action:z.literal('refresh')}).strict(),
  z.object({action:z.literal('brief'),post:z.number().int().positive().safe(),checksum:z.string().regex(/^[a-f0-9]{64}$/)}).strict()
]);
type Stored={report:string;checksum:string;source:WordPressCheck['source']};
const active=` FROM operational_sites w
 JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
 JOIN site_inventory i ON i.website_id=w.id AND i.platform='wordpress'
 JOIN businesses b ON b.id=w.business_id AND b.organization_id='webxni' AND b.status!='archived'`;
const here=` WHERE w.id=? AND w.business_id=? AND w.canonical_domain=?`;
const editor=` AND EXISTS(SELECT 1 FROM studio_memberships m JOIN users u ON u.id=m.user_id AND u.status='active'
 WHERE m.user_id=? AND ((m.role='webxni_admin' AND m.business_id IS NULL AND m.website_id IS NULL) OR
  (m.business_id=w.business_id AND (m.role='business_owner' AND m.website_id IS NULL OR
   m.role='editor' AND (m.website_id IS NULL OR m.website_id=w.id)))))`;

export async function postReview(db:D1Database,site:Site):Promise<WordPressCheck|null>{
  if(site.platform!=='wordpress'||!site.enabled||!site.authorized)return null;
  const row=await db.prepare('SELECT r.report,r.source,r.checksum'+active+
    ' JOIN wordpress_public_reports r ON r.website_id=w.id AND r.domain=w.canonical_domain'+here)
    .bind(site.id,site.business_id,site.canonical_domain).first<Stored>();
  if(!row||await digest(row.report)!==row.checksum)return null;
  const value=JSON.parse(row.report) as WordPressPublic;
  if(value.domain!==site.canonical_domain||value.rows.some(r=>!publicTaskPath(r.path)))return null;
  return {...value,source:row.source,checksum:row.checksum};
}

// Keep arbitrary public HTML, text and post titles out of the analytics
// response. An agent may inspect the listed URLs with a separate grant.
export function publicPostMetrics(data:WordPressCheck){
  return {checkedAt:data.checkedAt,source:data.source,reportedTotal:data.reportedTotal,returned:data.returned,
    excluded:data.excluded,checksum:data.checksum,...postCounts(data),
    findings:data.rows.filter(postFlag).map(({path,id,placeholder,sameText,sameTitle,samePath})=>({
      path,id,placeholder,matchingBodies:sameText,matchingTitles:sameTitle,matchingPaths:samePath}))};
}
async function refresh(c:SiteContext){
  const {db,site,id,b,user}=c;
  await rate(db,'public-posts:'+id,4,3600);
  const data=await publicPosts(c.env.SITE_FETCH??fetch,site.canonical_domain)
    .catch(()=>fail(502,'Unable to verify the public WordPress post list. Check the crawl policy and the public REST endpoint. The previous report is unchanged.'));
  const value=JSON.stringify(data),hash=await digest(value);
  try{
    await db.batch([
      db.prepare(`INSERT INTO wordpress_public_reports(website_id,domain,source,report,checksum,checked_at)
       VALUES((SELECT w.id ${active} ${here} ${editor} AND NOT EXISTS (SELECT 1 FROM wordpress_public_reports r
        WHERE r.website_id=w.id AND r.domain=w.canonical_domain AND r.checked_at>?)),?,'worker',?,?,?)
       ON CONFLICT(website_id,domain) DO UPDATE SET source=excluded.source,report=excluded.report,
       checksum=excluded.checksum,checked_at=excluded.checked_at`)
        .bind(id,b,site.canonical_domain,user,data.checkedAt,data.domain,value,hash,data.checkedAt),
      audit(db,b,user,'wordpress.public-check','website',id,{...postCounts(data),checkedAt:data.checkedAt,checksum:hash})
    ]);
  }catch{fail(409,'The website, permission or report changed. Reopen SEO & insights.');}
  return respond({count:data.rows.length,flagged:postCounts(data).flagged});
}

function research(data:WordPressCheck,row:PostSample){
  const url='https://'+data.domain+row.path;
  const others=data.rows.filter(r=>row.samePath.includes(r.id)||row.sameTitle.includes(r.id)||row.sameText.includes(r.id));
  const paths=[...new Set([url,...others.map(r=>'https://'+data.domain+r.path)])];
  const notes=[
    'Private editorial research. Check the original post before preparing anything for release.',
    'WordPress post '+row.id+' · '+url,'Public record observed '+data.checkedAt+' · '+row.words+' words',
    row.placeholder==='welcome'?'This looks like the default WordPress welcome post.':row.placeholder?'The body includes placeholder text.':'',
    row.sameText.length?'The normalized body also appeared in posts '+row.sameText.join(', ')+'.':'',
    row.sameTitle.length?'The normalized title also appeared in posts '+row.sameTitle.join(', ')+'.':'',
    row.samePath.length?'The same public path also belongs to post IDs '+row.samePath.join(', ')+'. Verify the intended post ID before making any changes.':'',
    'Check the public status, Search Console clicks and links. Select an original topic only if it serves a real customer need.',
    'For an update, import the existing post by ID and preserve its address. A new article is a separate publication.',
    'Measure the chosen URL’s index status, clicks and qualified inquiries over comparable periods.',
    'Evidence SHA-256 · '+data.checksum
  ].filter(Boolean).join('\n');
  return {notes,sources:paths.slice(0,15).map(url=>({url}))};
}

async function brief(c:SiteContext,post:number,checksum:string){
  const {db,site,id,b,user}=c;
  const data=await postReview(db,site);
  if(!data||data.checksum!==checksum)fail(409,'Refresh this post review before saving a brief.');
  const row=data.rows.find(r=>r.id===post);
  if(!row)fail(404,'Post outside the current report.');
  // Stable UUIDv8 for this reviewed source. Repeating a selection reopens
  // the existing research without overwriting any intervening edits.
  const key=await digest(JSON.stringify(['wp-public-brief',id,data.domain,post,row.path,row.title,row.hash]));
  const article=[key.slice(0,8),key.slice(8,12),'8'+key.slice(13,16),'8'+key.slice(17,20),key.slice(20,32)].join('-');
  const existing=()=>db.prepare(`SELECT a.id ${active} JOIN blog_posts a ON a.website_id=w.id AND a.id=?
    AND a.stage IN ('idea','research','draft','review') ${here} ${editor}`)
    .bind(article,id,b,data.domain,user).first();
  if(await existing())return respond({id:article,created:false});
  await rate(db,'public-brief:'+id,16,3600);
  const title=('Review · '+(row.title||'WordPress post '+post)).slice(0,158);
  const outline={audience:'',primaryKeyword:'',intent:'Review this topic and decide whether to update an existing post or write a distinct article.',
    outline:['Confirm the question customers are asking','Verify service details and credible sources','Choose the relevant next step for a visitor']};
  try{
    await db.batch([
      db.prepare(`INSERT INTO blog_posts(id,website_id,author_id,title,slug,stage,brief_json,content_json,research_json)
        VALUES(?,(SELECT w.id ${active} JOIN wordpress_public_reports r ON r.website_id=w.id AND r.domain=w.canonical_domain
          ${here} ${editor} AND r.checksum=?),?,?,?,'research',?,?,?)`)
       .bind(article,id,b,data.domain,user,checksum,user,title,'research-'+post+'-'+key.slice(0,8),JSON.stringify(outline),
        JSON.stringify({body:'',metaTitle:'',metaDescription:''}),JSON.stringify(research(data,row))),
      audit(db,b,user,'wordpress.research','blog_post',article,{website:id,post,path:row.path,checksum})
    ]);
  }catch{
    if(await existing())return respond({id:article,created:false});
    fail(409,'The site, report or brief changed. Refresh before continuing.');
  }
  return respond({id:article,created:true},201);
}

export async function reviewPosts(c:SiteContext){
  requireAccess(c.edit);
  network(c.site);
  if(c.site.platform!=='wordpress')fail(409,'Select a verified WordPress site.');
  const input=op.parse(await readBody(c.request,650));
  return input.action==='refresh'?refresh(c):brief(c,input.post,input.checksum);
}
