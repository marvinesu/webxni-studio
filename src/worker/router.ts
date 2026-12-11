import { blogDrafts, businesses, leads, websites } from './seed';
import { getSeoInsights, runSeoAudits } from './seo-auditor';

export interface Env {
  ASSETS?: Fetcher;
  APP_ENV?: string;
  WEBXNI_DB?: D1Database;
  MEDIA?: R2Bucket;
}

interface MembershipRow {
  user_id: string;
  email: string;
  display_name: string;
  role: 'webxni_admin' | 'business_owner' | 'editor';
  business_id: string | null;
}

interface Session {
  userId: string;
  email: string;
  displayName: string;
  memberships: Array<{ role: MembershipRow['role']; businessId: string | null }>;
}

interface SeoKeywordRow {
  id: string;
  website_id: string;
  website_name: string;
  keyword: string;
  location: string;
  target_url: string;
  position: number | null;
  previous_position: number | null;
  search_volume: number | null;
  impressions: number | null;
  clicks: number | null;
  checked_at: string | null;
}

const securityHeaders: Record<string, string> = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'x-robots-tag': 'noindex,nofollow',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...securityHeaders, 'content-type': 'application/json; charset=utf-8' },
  });

const byBusiness = <T extends { businessId: string }>(rows: T[], businessId: string) =>
  rows.filter((row) => row.businessId === businessId);

const developmentSession: Session = {
  userId: 'user-webxni-admin',
  email: 'local@webxni.test',
  displayName: 'Local WebXNI Admin',
  memberships: [{ role: 'webxni_admin', businessId: null }],
};

async function authenticate(request: Request, env: Env): Promise<Session | Response> {
  if (env.APP_ENV !== 'production') return developmentSession;

  const email = request.headers.get('cf-access-authenticated-user-email')?.trim().toLowerCase();
  const accessAssertion = request.headers.get('cf-access-jwt-assertion');
  if (!email || !accessAssertion) return json({ error: 'Authentication required' }, 401);
  if (!env.WEBXNI_DB) return json({ error: 'Authentication storage unavailable' }, 503);

  const result = await env.WEBXNI_DB.prepare(
    `SELECT u.id AS user_id, u.email, u.display_name, m.role, m.business_id
     FROM users u
     JOIN memberships m ON m.user_id = u.id
     WHERE lower(u.email) = ? AND u.status = 'active'`,
  ).bind(email).all<MembershipRow>();

  if (!result.results.length) return json({ error: 'Account access is not assigned' }, 403);
  const [first] = result.results;
  return {
    userId: first.user_id,
    email: first.email,
    displayName: first.display_name,
    memberships: result.results.map((row) => ({ role: row.role, businessId: row.business_id })),
  };
}

const canAccessBusiness = (session: Session, businessId: string) =>
  session.memberships.some(
    (membership) => membership.role === 'webxni_admin' || membership.businessId === businessId,
  );

const hasGlobalAccess = (session: Session) =>
  session.memberships.some((membership) => membership.role === 'webxni_admin');

async function getSeoKeywords(env: Env, businessId: string) {
  if (!env.WEBXNI_DB) return [];
  const result = await env.WEBXNI_DB.prepare(
    `SELECT
       k.id,
       k.website_id,
       w.name AS website_name,
       k.keyword,
       k.location,
       k.target_url,
       s.position,
       s.previous_position,
       s.search_volume,
       s.impressions,
       s.clicks,
       s.checked_at
     FROM seo_keywords k
     JOIN websites w ON w.id = k.website_id
     LEFT JOIN seo_keyword_snapshots s ON s.id = (
       SELECT latest.id
       FROM seo_keyword_snapshots latest
       WHERE latest.keyword_id = k.id
       ORDER BY latest.checked_at DESC
       LIMIT 1
     )
     WHERE w.business_id = ? AND k.active = 1
     ORDER BY k.created_at DESC`,
  ).bind(businessId).all<SeoKeywordRow>();

  return result.results.map((row) => ({
    id: row.id,
    websiteId: row.website_id,
    websiteName: row.website_name,
    keyword: row.keyword,
    location: row.location,
    targetUrl: row.target_url,
    position: row.position,
    previousPosition: row.previous_position,
    searchVolume: row.search_volume,
    impressions: row.impressions,
    clicks: row.clicks,
    checkedAt: row.checked_at,
  }));
}

export async function handleRequest(request: Request, env: Env = {}): Promise<Response> {
  const url = new URL(request.url);
  const seoKeywordPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/seo\/keywords$/);
  const seoAuditPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/seo\/audit$/);
  const revisionPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/websites\/([a-z0-9-]+)\/revisions$/);

  if (!url.pathname.startsWith('/api/')) {
    if (!env.ASSETS) return new Response('WebXNI Studio', { headers: { 'content-type': 'text/plain' } });
    return env.ASSETS.fetch(request);
  }

  const isAllowedPost = request.method === 'POST' && (url.pathname === '/api/agent/plan' || seoKeywordPath || seoAuditPath || revisionPath);
  if (request.method !== 'GET' && !isAllowedPost) {
    return json({ error: 'Method not allowed' }, 405);
  }

  if (url.pathname === '/api/health') {
    return json({
      ok: true,
      service: 'webxni-studio',
      environment: env.APP_ENV ?? 'test',
      dependencies: {
        database: Boolean(env.WEBXNI_DB),
        media: Boolean(env.MEDIA),
      },
    });
  }

  const session = await authenticate(request, env);
  if (session instanceof Response) return session;

  if (url.pathname === '/api/session') return json({ session });

  if (url.pathname === '/api/businesses') {
    const allowedBusinesses = hasGlobalAccess(session)
      ? businesses
      : businesses.filter((business) => canAccessBusiness(session, business.id));
    return json({ businesses: allowedBusinesses });
  }

  if (seoKeywordPath) {
    const businessId = seoKeywordPath[1];
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (!businesses.some((business) => business.id === businessId)) return json({ error: 'Business not found' }, 404);

    if (request.method === 'GET') return json({ keywords: await getSeoKeywords(env, businessId) });
    if (!env.WEBXNI_DB) return json({ error: 'SEO storage unavailable' }, 503);

    const body = (await request.json().catch(() => null)) as {
      websiteId?: string;
      keyword?: string;
      location?: string;
      targetUrl?: string;
    } | null;
    const keyword = body?.keyword?.trim();
    const location = body?.location?.trim() || 'United States';
    if (!body?.websiteId || !keyword || keyword.length < 2 || keyword.length > 120) {
      return json({ error: 'Choose a website and enter a keyword between 2 and 120 characters' }, 400);
    }
    if (location.length > 100) return json({ error: 'Location is too long' }, 400);

    const website = await env.WEBXNI_DB.prepare(
      'SELECT id, name, canonical_domain FROM websites WHERE id = ? AND business_id = ?',
    ).bind(body.websiteId, businessId).first<{ id: string; name: string; canonical_domain: string }>();
    if (!website) return json({ error: 'Website not found for this business' }, 404);

    let targetUrl: URL;
    try {
      targetUrl = new URL(body.targetUrl || `https://${website.canonical_domain}/`);
    } catch {
      return json({ error: 'Enter a valid target URL' }, 400);
    }
    const canonicalHost = website.canonical_domain.replace(/^www\./, '').toLowerCase();
    const targetHost = targetUrl.hostname.replace(/^www\./, '').toLowerCase();
    if (targetUrl.protocol !== 'https:' || targetHost !== canonicalHost) {
      return json({ error: 'Target URL must use HTTPS on the selected website domain' }, 400);
    }

    const id = crypto.randomUUID();
    try {
      await env.WEBXNI_DB.batch([
        env.WEBXNI_DB.prepare(
          `INSERT INTO seo_keywords
           (id, website_id, keyword, location, target_url, created_by)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind(id, website.id, keyword, location, targetUrl.toString(), session.userId),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, ?, 'user', 'seo.keyword.create', 'seo_keyword', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, id, JSON.stringify({ websiteId: website.id })),
      ]);
    } catch {
      return json({ error: 'This keyword and location are already being monitored' }, 409);
    }

    return json({
      keyword: {
        id,
        websiteId: website.id,
        websiteName: website.name,
        keyword,
        location,
        targetUrl: targetUrl.toString(),
        position: null,
        previousPosition: null,
        searchVolume: null,
        impressions: null,
        clicks: null,
        checkedAt: null,
      },
    }, 201);
  }

  if (seoAuditPath) {
    const businessId = seoAuditPath[1];
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (!businesses.some((business) => business.id === businessId)) return json({ error: 'Business not found' }, 404);
    if (!env.WEBXNI_DB) return json({ error: 'SEO storage unavailable' }, 503);
    const run = await runSeoAudits(env, { businessId, runType: 'manual' });
    const insights = await getSeoInsights(env, businessId);
    return json({ run, insights });
  }

  if (revisionPath) {
    const [, businessId, websiteId] = revisionPath;
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (!env.WEBXNI_DB) return json({ error: 'Revision storage unavailable' }, 503);
    const website = await env.WEBXNI_DB.prepare(
      `SELECT id, name, canonical_domain, repository_full_name, adapter
       FROM websites WHERE id = ? AND business_id = ?`,
    ).bind(websiteId, businessId).first<{
      id: string; name: string; canonical_domain: string; repository_full_name: string; adapter: string;
    }>();
    if (!website) return json({ error: 'Website not found for this business' }, 404);

    if (request.method === 'GET') {
      const result = await env.WEBXNI_DB.prepare(
        `SELECT id, state, summary, payload_json, created_at
         FROM revisions WHERE website_id = ?
         ORDER BY created_at DESC LIMIT 20`,
      ).bind(websiteId).all<{ id: string; state: string; summary: string; payload_json: string; created_at: string }>();
      return json({ revisions: result.results.map((row) => ({
        id: row.id,
        state: row.state,
        summary: row.summary,
        payload: JSON.parse(row.payload_json),
        createdAt: row.created_at,
      })) });
    }

    const body = (await request.json().catch(() => null)) as {
      pagePath?: string;
      pageTitle?: string;
      metaDescription?: string;
      headline?: string;
      summary?: string;
    } | null;
    const pagePath = body?.pagePath?.trim();
    const pageTitle = body?.pageTitle?.trim();
    const metaDescription = body?.metaDescription?.trim() ?? '';
    const headline = body?.headline?.trim() ?? '';
    const summary = body?.summary?.trim();
    if (!pagePath || !pagePath.startsWith('/') || pagePath.length > 200) {
      return json({ error: 'Page path must start with / and be 200 characters or fewer' }, 400);
    }
    if (!pageTitle || pageTitle.length > 160) return json({ error: 'Page title is required and must be 160 characters or fewer' }, 400);
    if (metaDescription.length > 320) return json({ error: 'Meta description must be 320 characters or fewer' }, 400);
    if (headline.length > 200) return json({ error: 'Headline must be 200 characters or fewer' }, 400);
    if (!summary || summary.length < 5 || summary.length > 300) return json({ error: 'Change summary must be between 5 and 300 characters' }, 400);

    const revisionId = crypto.randomUUID();
    const payload = {
      kind: 'page-content',
      pagePath,
      fields: { pageTitle, metaDescription, headline },
      website: {
        id: website.id,
        domain: website.canonical_domain,
        repository: website.repository_full_name,
        adapter: website.adapter,
      },
    };
    await env.WEBXNI_DB.batch([
      env.WEBXNI_DB.prepare(
        `INSERT INTO revisions
         (id, website_id, created_by, source, state, summary, payload_json)
         VALUES (?, ?, ?, 'manual', 'draft', ?, ?)`,
      ).bind(revisionId, websiteId, session.userId, summary, JSON.stringify(payload)),
      env.WEBXNI_DB.prepare(
        `INSERT INTO audit_events
         (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
         VALUES (?, 'webxni', ?, ?, 'user', 'revision.create', 'revision', ?, ?)`,
      ).bind(crypto.randomUUID(), businessId, session.userId, revisionId, JSON.stringify({ websiteId, pagePath })),
    ]);

    return json({
      revision: {
        id: revisionId,
        state: 'draft',
        summary,
        payload,
        createdAt: new Date().toISOString(),
      },
    }, 201);
  }

  const match = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/(workspace|websites|leads|blog)$/);
  if (match) {
    const [, businessId, resource] = match;
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    const business = businesses.find((item) => item.id === businessId);
    if (!business) return json({ error: 'Business not found' }, 404);

    const scopedWebsites = byBusiness(websites, businessId);
    const scopedLeads = byBusiness(leads, businessId);
    const scopedBlog = byBusiness(blogDrafts, businessId);

    if (resource === 'websites') return json({ websites: scopedWebsites });
    if (resource === 'leads') return json({ leads: scopedLeads });
    if (resource === 'blog') return json({ drafts: scopedBlog });
    const [seoKeywords, seoInsights] = await Promise.all([
      getSeoKeywords(env, businessId),
      getSeoInsights(env, businessId),
    ]);
    return json({ business, websites: scopedWebsites, leads: scopedLeads, drafts: scopedBlog, seoKeywords, seoInsights });
  }

  if (url.pathname === '/api/agent/plan') {
    const body = (await request.json().catch(() => null)) as { businessId?: string; prompt?: string } | null;
    if (!body?.businessId || !businesses.some((business) => business.id === body.businessId)) {
      return json({ error: 'Select a valid business' }, 400);
    }
    if (!canAccessBusiness(session, body.businessId)) return json({ error: 'Business access denied' }, 403);
    if (!body.prompt || body.prompt.trim().length < 5 || body.prompt.length > 1000) {
      return json({ error: 'Describe the requested change in 5–1000 characters' }, 400);
    }
    return json({
      status: 'proposal',
      businessId: body.businessId,
      summary: 'The agent connection is not enabled yet. This request is saved as a safe proposal only.',
      steps: ['Inspect the selected website adapter', 'Prepare a revision', 'Build a preview', 'Request approval'],
    }, 202);
  }

  return json({ error: 'Not found' }, 404);
}
