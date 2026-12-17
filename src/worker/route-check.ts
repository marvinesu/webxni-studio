import type {RouteCheck} from '../shared/cloudflare';
import {allowedAuditPath,knownPage,publicTaskPath} from './lab';
import {audit,fail,rate,requireAccess} from './policy';
import {publicGet,robotsFor} from './public-site';
import {network,type Site,type SiteContext} from './sites';

export async function routeChecks(db:D1Database,site:Site){
  if(!site.enabled||!site.authorized)return [];
  const rows=await db.prepare(`SELECT path,http_status status,checked_at checkedAt,source FROM site_route_checks
    WHERE website_id=? AND domain=? ORDER BY checked_at DESC LIMIT 150`)
    .bind(site.id,site.canonical_domain).all<RouteCheck>();
  return rows.results.filter(x=>publicTaskPath(x.path));
}
export async function checkRoute(c:SiteContext,path:string){
  requireAccess(c.edit);network(c.site);
  await knownPage(c.db,c.id,allowedAuditPath(path));
  await rate(c.db,'route-check:'+c.id,24,600);
  const domain=c.site.canonical_domain;
  const fetcher=c.env.SITE_FETCH??fetch;
  const robots=await robotsFor(fetcher,domain);
  const allowed=(p:string)=>p===path&&robots.allows(p);
  if(!allowed(path))fail(403,'The selected URL is excluded by robots.txt.');
  const {response,finalUrl}=await publicGet(fetcher,new URL('https://'+domain+path),domain,'text/html','page',allowed)
    .catch(()=>fail(502,'This path redirects elsewhere or is unavailable. Check the final route and discovery.'));
  await response.body?.cancel();
  if(!allowed(finalUrl.pathname+finalUrl.search))fail(403,'Only the selected path can be verified.');
  const status=response.status,checkedAt=new Date().toISOString();
  const changes=await c.db.batch([c.db.prepare(`INSERT INTO site_route_checks(website_id,domain,path,http_status,checked_at,source)
    SELECT w.id,w.canonical_domain,?,?,?,'worker' FROM operational_sites w JOIN site_permissions p
      ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
    WHERE w.id=? AND w.canonical_domain=? AND w.business_id=?
    ON CONFLICT(website_id,domain,path) DO UPDATE SET http_status=excluded.http_status,checked_at=excluded.checked_at,source='worker'
    WHERE site_route_checks.checked_at<=excluded.checked_at`)
    .bind(path,status,checkedAt,c.id,domain,c.b),
    audit(c.db,c.b,c.user,'metrics.check-route','website',c.id,{path,status,checkedAt})]);
  if(!changes[0].meta.changes)fail(409,'Access or the latest check changed. Reload the site.');
  return {path,status,checkedAt,source:'worker'} satisfies RouteCheck;
}
