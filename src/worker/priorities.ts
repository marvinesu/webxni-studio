import type {Env} from './router';
import {digest,fail,isAdmin,requireAccess,respond,type Session} from './policy';
import {publicChecks,type PriorityView,type SiteSignals} from '../shared/priorities';
import {postCounts,type WordPressPublic} from '../shared/public-posts';
import {sharedModelManaged} from './model-access';
import {homepageEvidence} from './home-evidence';

type Row={
  id:string; domain:string; fresh:number; pending:number; deliveryIssues:number; drafts:number;
  broken:number; brokenAt:string|null; auditId:string|null; auditAt:string|null; noindex:number; accessibility:number; flags:string; responseMs:number|null; htmlBytes:number|null;
  posts:string|null; checksum:string|null; agent:number;
};

// Only operational, verified websites owned by this human. Keep raw form
// fields, notification recipients, model instructions and article copy out.
const select=`SELECT w.id,w.canonical_domain domain,
  (SELECT count(*) FROM leads l WHERE l.website_id=w.id AND l.business_id=w.business_id AND l.status='new') fresh,
  (SELECT count(*) FROM existing_submissions x WHERE x.website_id=w.id AND x.state='review') pending,
  (SELECT count(*) FROM lead_deliveries d JOIN leads l ON l.id=d.lead_id AND l.website_id=w.id AND l.business_id=w.business_id
     WHERE d.website_id=w.id AND d.status IN ('failed','bounced','unconfirmed','delayed')) deliveryIssues,
  (SELECT count(*) FROM blog_posts a WHERE a.website_id=w.id AND a.stage IN ('draft','review')) drafts,
  (SELECT count(*) FROM site_route_checks r WHERE r.website_id=w.id AND r.domain=w.canonical_domain AND r.path!='/' AND r.http_status=404) broken,
  (SELECT max(checked_at) FROM site_route_checks r WHERE r.website_id=w.id AND r.domain=w.canonical_domain AND r.path!='/' AND r.http_status=404) brokenAt,
  a.id auditId,a.checked_at auditAt,json_extract(a.summary_json,'$.page.noindex') noindex,
  EXISTS(SELECT 1 FROM json_each(a.summary_json,'$.findings') f
    WHERE f.type='object' AND json_extract(f.value,'$.area')='accessibility' AND json_extract(f.value,'$.priority') IN ('high','medium')) accessibility,
  json_extract(a.summary_json,'$.page.responseMs') responseMs,json_extract(a.summary_json,'$.page.htmlBytes') htmlBytes,
  (SELECT json_group_array(DISTINCT json_extract(f.value,'$.code')) FROM json_each(a.summary_json,'$.findings') f
    WHERE f.type='object' AND json_extract(f.value,'$.code') IN (SELECT value FROM json_each(?))) flags,
  v.report posts,v.checksum,
  EXISTS(SELECT 1 FROM assistant_profiles ap JOIN site_connections s ON s.website_id=ap.website_id AND s.provider=json_extract(ap.config_json,'$.provider')
     WHERE ap.website_id=w.id AND ap.enabled=1 AND s.state='connected' AND s.provider IN ('anthropic','openai')
       AND (coalesce(json_extract(s.public_config,'$.shared'),0)=0 OR ${sharedModelManaged})
       AND EXISTS(SELECT 1 FROM json_each(ap.config_json,'$.tools') WHERE value='assist')
       AND EXISTS(SELECT 1 FROM json_each(ap.config_json,'$.tools') WHERE value='research')) agent
  FROM operational_sites w JOIN businesses b ON b.id=w.business_id AND b.organization_id='webxni' AND b.status!='archived'
  JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
  LEFT JOIN site_inventory i ON i.website_id=w.id
  LEFT JOIN wordpress_public_reports v ON i.platform='wordpress' AND v.website_id=w.id AND v.domain=w.canonical_domain
  LEFT JOIN seo_audits a ON a.id=(SELECT z.id FROM seo_audits z WHERE z.website_id=w.id AND z.status='completed'
    AND CASE WHEN json_valid(z.summary_json) THEN json_type(z.summary_json,'$.findings')='array'
    ELSE 0 END
    AND json_extract(z.summary_json,'$.page.url') IN ('https://'||w.canonical_domain||'/', CASE WHEN substr(w.canonical_domain,1,4)='www.' THEN 'https://'||substr(w.canonical_domain,5)||'/' ELSE 'https://www.'||w.canonical_domain||'/' END)
    ORDER BY datetime(z.checked_at) DESC,z.rowid DESC LIMIT 1)
  WHERE (? OR w.business_id IN (SELECT value FROM json_each(?))) ORDER BY w.id`;

export async function priorities(env:Env,session:Session) {
  const db=env.WEBXNI_DB;
  if(!db)fail(503,'Website directory unavailable');
  const admin=isAdmin(session);
  const owners=session.service?[]:session.memberships.filter(m=>m.role==='business_owner' && m.businessId && !m.websiteId).map(m=>m.businessId);
  requireAccess(admin || owners.length);
  const {results}=await db.prepare(select).bind(JSON.stringify(publicChecks),session.userId,+admin,JSON.stringify(owners)).all<Row>();
  const evidence=await homepageEvidence(db,results);
  const sites:SiteSignals[]=[];
  for(const r of results) {
    const details=evidence.get(r.id);
    if(!details)continue;
    const {id,domain,fresh,pending,deliveryIssues,drafts,broken,brokenAt}=r;
    const audit=r.auditId && r.auditAt ? {id:r.auditId,checkedAt:r.auditAt,noindex:!!r.noindex,accessibility:!!r.accessibility,
      flags:JSON.parse(r.flags),responseMs:r.responseMs,htmlBytes:r.htmlBytes} : null;
    let posts: SiteSignals['posts']=null;
    if(r.posts && r.checksum===await digest(r.posts)) {
      const report=JSON.parse(r.posts) as WordPressPublic;
      if (report.domain===domain) {
        const {flagged,checked}=postCounts(report);
        posts={flagged,checked,checkedAt:report.checkedAt};
      }
    }
    sites.push({id,domain,...details,agent:!!r.agent,posts,audit,broken,brokenAt,inbox:{fresh,pending,deliveryIssues},drafts});
  }
  return respond({asOf:new Date().toISOString(),sites} satisfies PriorityView);
}
