import type { TopicIndex, TopicPage } from '../shared/article-text';
import type { SiteOnboardingDiscovery } from '../shared/types';
import { publicTaskPath } from './lab';
import { postReview } from './public-posts';
import { fail, respond } from './policy';
import { findSite } from './sites';
import { inScope, publicDomain } from './public-site';

// Use existing, scoped evidence. Draft text never leaves the browser for this check.
export async function blogTopics(db:D1Database, business:string, siteId:string) {
  const site=await findSite(db,siteId);
  if(!site || site.business_id!==business || site.status==='archived' || !site.enabled || !site.authorized ||
      !publicDomain(site.canonical_domain)) fail(404,'No verified website evidence available');
  const domain=site.canonical_domain;
  const raw=await db.prepare(`SELECT report FROM discovery_reports WHERE website_id=?
    AND json_extract(report,'$.domain')=? AND json_extract(report,'$.websiteId')=?
    AND json_extract(report,'$.state') IN ('ready','partial') ORDER BY rowid DESC LIMIT 1`)
    .bind(siteId,domain,siteId).first<string>('report');
  const scan:SiteOnboardingDiscovery|null=raw?JSON.parse(raw):null;
  const wp=await postReview(db,site);
  const pages=new Map<string,TopicPage>();
  function add(path:string,title:string|null,postId?:number,repeated=false) {
    if (path==='/' || !publicTaskPath(path)) return;
    const row:TopicPage=pages.get(path)??{path,title:'',postIds:[],repeatedText:false};
    if(title && (!row.title || postId)) row.title=title.slice(0,240);
    if(postId && !row.postIds.includes(postId)) row.postIds.push(postId);
    if(repeated) row.repeatedText=true;
    pages.set(path,row);
  }
  for(const row of scan?.pages??[]) {
    try {
      const u=new URL(row.url);
      if(!inScope(u,domain) || u.pathname!==row.path || u.search || u.hash) continue;
      add(row.path,row.title || row.headline);
    } catch { continue; }
  }
  for(const row of wp?.rows??[]) add(row.path,row.title,row.id,row.sameText.length>0);
  const result:TopicIndex={domain,scanDate:scan?.checkedAt??null,wordpressDate:wp?.checkedAt??null,pages:[...pages.values()]};
  return respond(result);
}
