import type {ConnectionsView,Coverage,ReleaseGate} from '../shared/coverage';
import {pilot} from './documents';
import {staticRenderer} from './layout-profile';
import {fail,isAdmin,requireAccess,respond,type Session} from './policy';
import {appScope} from './providers';
import type {Env} from './router';
import type {Site} from './sites';

// Keep this projection independent of the credential table's sealed values, provider
// identifiers, intake payloads and advanced assistant settings. A user's scoped
// reviewer/editor memberships never enter the list, even alongside an owner role.
const rows=`SELECT w.id,w.business_id,w.adapter,w.canonical_domain,w.repository_full_name,w.production_branch,w.cloudflare_project,
  i.platform,w.id IN (SELECT id FROM operational_sites) enabled,
  p.authorized_host IS w.canonical_domain authorized,
  (i.platform='repository' AND i.domain_verified_at IS NOT NULL AND i.repository_verified_at IS NOT NULL AND
   i.deployment_verified_at IS NOT NULL AND length(i.verified_sha)=40) mapped,
  v.website_id IS NOT NULL layout, json_extract(v.fields_json,'$.canCreate') canCreate,
  (SELECT json_group_object(c.provider,json_object('state',c.state,'lastSync',c.last_sync,
    'empty',coalesce((SELECT totals='{}' FROM measurement_history m WHERE m.website_id=w.id AND m.provider=c.provider
      AND m.property=json_extract(c.public_config,'$.property') ORDER BY m.sync_time DESC,m.rowid DESC LIMIT 1),0)))
    FROM site_connections c WHERE c.website_id=w.id AND c.state!='disconnected' AND c.provider IN
    ('gsc','ga4','clarity','cloudflare','wordpress','openai','anthropic','resend')) providers,
  (SELECT json_extract(c.public_config,'$.canPublishPages') OR json_extract(c.public_config,'$.canPublishPosts')
    FROM site_connections c WHERE c.website_id=w.id AND c.provider='wordpress' AND c.state='connected') wpAccess,
  (SELECT json_extract(c.public_config,'$.pages') FROM site_connections c WHERE c.website_id=w.id AND c.provider='wordpress') wpPages,
  (SELECT max(cs.captured) FROM clarity_snapshots cs WHERE cs.website_id=w.id AND cs.business_id=w.business_id
    AND cs.domain=w.canonical_domain AND p.authorized_host=w.canonical_domain) clarityAt,
  (SELECT count(*) FROM studio_report_history d WHERE d.website_id=w.id) historical,
  (SELECT MAX(r.captured_at) FROM cloudflare_reports r WHERE r.website_id=w.id AND r.domain=w.canonical_domain
    AND p.authorized_host=w.canonical_domain AND (r.origin='operator' OR EXISTS(SELECT 1 FROM site_connections c
      WHERE c.website_id=w.id AND c.provider='cloudflare' AND c.state!='disconnected'))) edgeAt,
  (SELECT max(created_at) FROM discovery_reports d WHERE d.website_id=w.id) discovery,
  (SELECT max(checked_at) FROM seo_audits a WHERE a.website_id=w.id AND a.status='completed' AND json_valid(a.summary_json)
    AND json_type(a.summary_json,'$.findings')='array') audit,
  (SELECT count(*) FROM site_documents d WHERE d.website_id=w.id) pages,
  (SELECT state FROM site_releases r WHERE r.website_id=w.id ORDER BY r.rowid DESC LIMIT 1) release,
  (SELECT enabled FROM assistant_profiles a WHERE a.website_id=w.id) agent,
  (SELECT count(*) FROM site_agents a WHERE a.website_id=w.id AND state='active' AND expires_at>unixepoch()) keys,
  (SELECT count(*) FROM site_schedules a WHERE a.website_id=w.id AND enabled=1) schedules,
  (SELECT state FROM agent_runs a WHERE a.website_id=w.id ORDER BY a.rowid DESC LIMIT 1) lastJob,
  EXISTS(SELECT 1 FROM lead_sources s WHERE s.website_id=w.id AND s.kind='form' AND s.domain=w.canonical_domain) forms,
  EXISTS(SELECT 1 FROM lead_sources s WHERE s.website_id=w.id AND s.kind='call' AND s.domain=w.canonical_domain) calls,
  (SELECT CASE WHEN m.last_issue IS NOT NULL THEN 'error' WHEN m.enabled=1 THEN 'active' ELSE 'paused' END
    FROM existing_inboxes m WHERE m.website_id=w.id AND m.business_id=w.business_id AND m.domain=w.canonical_domain
       AND m.project=w.cloudflare_project) importing,
  (SELECT count(*) FROM existing_submissions es WHERE es.website_id=w.id AND es.state='review') pendingReview,
  EXISTS(SELECT 1 FROM hostinger_sites h WHERE h.domain=w.canonical_domain) hosted,
  (SELECT CASE WHEN l.error IS NOT NULL THEN 'error' ELSE 'paired' END FROM runtime_links l WHERE l.website_id=w.id) runtime
  FROM websites w JOIN businesses b ON b.id=w.business_id
  LEFT JOIN site_permissions p ON p.website_id=w.id LEFT JOIN site_inventory i ON i.website_id=w.id
  LEFT JOIN layout_checks v ON v.website_id=w.id AND v.domain=w.canonical_domain AND v.repository=w.repository_full_name
   AND v.branch=w.production_branch AND v.project IS w.cloudflare_project AND v.renderer=?
  WHERE b.organization_id='webxni' AND b.status!='archived' AND w.status!='archived'
   AND (? OR w.business_id IN (SELECT value FROM json_each(?))) ORDER BY b.name,w.name`;
type Status=Site&Pick<Coverage,'id'|'release'|'historical'|'clarityAt'|'edgeAt'|'audit'|'discovery'|'pages'|'lastJob'|'schedules'|'keys'|'importing'|'pendingReview'>&{
  providers:string; wpAccess:number;wpPages:number;canCreate:number;mapped:number;layout:number;agent:number;
  hosted:number;forms:number;calls:number;runtime:Coverage['runtime']|null;
};
function gate(r:Status,adapter:Coverage['adapter'],app:boolean,prod:boolean):ReleaseGate{
  if(!r.enabled)return 'inactive';
  if(!r.authorized)return 'verify-domain';
  if(!adapter)return r.platform==='wordpress'?'connect-wp':'verify-layout';
  if(adapter==='static')return 'drafts-only';
  if(adapter==='astro'&&!r.mapped)return 'map-target';
  if(adapter==='astro'&&!app)return 'github';
  if(adapter==='wordpress'&&!r.wpAccess)return 'access';
  return prod?'review':'preview';
}
export async function coverage(env:Env,session:Session) {
  const db=env.WEBXNI_DB;
  if(!db)fail(503,'Website directory unavailable');
  const admin=isAdmin(session);
  const owners=session.service?[]:session.memberships.filter(m=>m.role==='business_owner'&&m.businessId&&!m.websiteId).map(m=>m.businessId);
  requireAccess(admin||owners.length>0);
  const production=env.APP_ENV==='production';
  const [sites,configured,consent]=await Promise.all([
    db.prepare(rows).bind(staticRenderer,+admin,JSON.stringify(owners)).all<Status>(),
    db.prepare('SELECT provider FROM site_credentials WHERE scope=?').bind(appScope).all<{provider:string}>(),
    db.prepare("SELECT 1 FROM provider_accounts WHERE actor=? AND provider='google'").bind(session.userId).first(),
  ]);
  const installed=(name:string)=>configured.results.some(r=>r.provider===name);
  const setup=admin?{google:installed('google'),github:installed('github'),hostinger:installed('hostinger')}:null;
  const result=sites.results.map((r):Coverage=>{
    const providers=JSON.parse(r.providers||'{}') as Coverage['providers'];
    for(const state of Object.values(providers))state.empty=!!state.empty;
    const adapter=!r.enabled||!r.authorized?null:pilot(r)?'astro':
      r.platform==='wordpress'&&providers.wordpress?.state==='connected'?'wordpress':
      r.platform==='repository'&&r.layout?'static':null;
    const {id,historical,clarityAt,edgeAt,discovery,audit,pages,keys,schedules,lastJob,release}=r;
    return {id,studioActive:!!r.enabled,providers,adapter,create:adapter==='astro'||adapter==='static'&&!!r.canCreate||adapter==='wordpress'&&!!r.wpPages,
      gate:gate(r,adapter,installed('github'),production),release,historical,clarityAt,edgeAt,discovery,audit,pages,agent:!!r.agent,
      hostinger:setup?.hostinger?!!r.hosted:null,forms:!!r.forms,calls:!!r.calls,importing:r.importing,pendingReview:r.pendingReview,runtime:r.runtime??'missing',keys,schedules,lastJob};
  });
  return respond({sites:result,production,setup,googleConsent:!!consent} satisfies ConnectionsView);
}
