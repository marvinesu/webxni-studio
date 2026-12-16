import { accessIdentity, isLocal } from './access';
import { blogDrafts, businesses, leads, settingsTestBusinesses, settingsTestWebsites, websites } from './seed';
import { getSeoInsights, runSeoAudits } from './seo-auditor';
import { discoverExistingWebsite, fetchImportableImage, type SiteFetcher } from './site-onboarding';

export interface Env {
  ASSETS?: Fetcher;
  APP_ENV?: string;
  ACCESS_AUD?: string;
  WEBXNI_DB?: D1Database;
  MEDIA?: R2Bucket;
  SITE_FETCH?: SiteFetcher;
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

interface BlogPostRow {
  id: string;
  business_id: string;
  website_id: string;
  website_name: string;
  title: string;
  slug: string;
  stage: 'idea' | 'research' | 'draft' | 'review';
  brief_json: string;
  research_json: string;
  content_json: string;
  updated_at: string;
}

interface LeadRow {
  id: string;
  business_id: string;
  website_id: string;
  website_name: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  source: string;
  service: string | null;
  message: string | null;
  status: 'new' | 'assigned' | 'contacted' | 'qualified' | 'estimate' | 'won' | 'lost' | 'spam' | 'archived';
  assigned_to: string | null;
  assigned_name: string | null;
  note_count: number;
  created_at: string;
  updated_at: string;
}

const leadStatuses = new Set(['new', 'assigned', 'contacted', 'qualified', 'estimate', 'won', 'lost', 'spam', 'archived']);

const mapLead = (row: LeadRow) => ({
  id: row.id,
  businessId: row.business_id,
  websiteId: row.website_id,
  websiteName: row.website_name,
  name: row.name,
  phone: row.phone,
  email: row.email,
  source: row.source,
  service: row.service,
  message: row.message,
  status: row.status,
  assignedTo: row.assigned_to,
  assignedName: row.assigned_name,
  noteCount: row.note_count,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const editableBlogStages = new Set(['idea', 'research', 'draft', 'review']);

const parseJsonObject = (value: string) => {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
};

const mapBlogPost = (row: BlogPostRow) => {
  const brief = parseJsonObject(row.brief_json);
  const research = parseJsonObject(row.research_json);
  const content = parseJsonObject(row.content_json);
  return {
    id: row.id,
    businessId: row.business_id,
    websiteId: row.website_id,
    websiteName: row.website_name,
    title: row.title,
    slug: row.slug,
    stage: row.stage,
    brief: {
      audience: typeof brief.audience === 'string' ? brief.audience : '',
      intent: typeof brief.intent === 'string' ? brief.intent : '',
      primaryKeyword: typeof brief.primaryKeyword === 'string' ? brief.primaryKeyword : '',
      outline: Array.isArray(brief.outline) ? brief.outline.filter((item): item is string => typeof item === 'string') : [],
    },
    research: {
      notes: typeof research.notes === 'string' ? research.notes : '',
      sources: Array.isArray(research.sources)
        ? research.sources.filter((item): item is { url: string; title?: string } => Boolean(item && typeof item === 'object' && typeof (item as { url?: unknown }).url === 'string'))
        : [],
    },
    content: {
      body: typeof content.body === 'string' ? content.body : '',
      metaTitle: typeof content.metaTitle === 'string' ? content.metaTitle : '',
      metaDescription: typeof content.metaDescription === 'string' ? content.metaDescription : '',
    },
    updatedAt: row.updated_at,
  };
};

async function getBlogPosts(env: Env, businessId: string) {
  if (!env.WEBXNI_DB) return byBusiness(blogDrafts, businessId);
  const result = await env.WEBXNI_DB.prepare(
    `SELECT p.id, w.business_id, p.website_id, w.name AS website_name, p.title, p.slug,
            p.stage, p.brief_json, p.research_json, p.content_json, p.updated_at
     FROM blog_posts p
     JOIN websites w ON w.id = p.website_id
     WHERE w.business_id = ? AND p.stage IN ('idea', 'research', 'draft', 'review')
     ORDER BY p.updated_at DESC`,
  ).bind(businessId).all<BlogPostRow>();
  return result.results.map(mapBlogPost);
}

type BlogPostInput = {
  websiteId?: string;
  title?: string;
  slug?: string;
  stage?: string;
  brief?: { audience?: string; intent?: string; primaryKeyword?: string; outline?: unknown };
  research?: { notes?: string; sources?: unknown };
  content?: { body?: string; metaTitle?: string; metaDescription?: string };
};

function validateBlogPostInput(body: BlogPostInput | null) {
  const websiteId = body?.websiteId?.trim();
  const title = body?.title?.trim();
  const slug = body?.slug?.trim().toLowerCase();
  const stage = body?.stage?.trim();
  if (!websiteId) return { error: 'Choose a website for this article' } as const;
  if (!title || title.length < 3 || title.length > 160) return { error: 'Title must be between 3 and 160 characters' } as const;
  if (!slug || slug.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return { error: 'Slug must use lowercase letters, numbers and single hyphens' } as const;
  if (!stage || !editableBlogStages.has(stage)) return { error: 'Choose idea, research, draft or review as the stage' } as const;

  const audience = body?.brief?.audience?.trim() ?? '';
  const intent = body?.brief?.intent?.trim() ?? '';
  const primaryKeyword = body?.brief?.primaryKeyword?.trim() ?? '';
  const outline = Array.isArray(body?.brief?.outline)
    ? body.brief.outline.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
    : [];
  const notes = body?.research?.notes?.trim() ?? '';
  const rawSources = Array.isArray(body?.research?.sources) ? body.research.sources : [];
  const sources: Array<{ url: string; title?: string }> = [];
  for (const source of rawSources) {
    if (!source || typeof source !== 'object' || typeof (source as { url?: unknown }).url !== 'string') {
      return { error: 'Every research source must include a valid URL' } as const;
    }
    const url = (source as { url: string }).url.trim();
    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Unsupported protocol');
    } catch {
      return { error: `Invalid research source: ${url}` } as const;
    }
    sources.push({ url });
  }
  const articleBody = body?.content?.body?.trim() ?? '';
  const metaTitle = body?.content?.metaTitle?.trim() ?? '';
  const metaDescription = body?.content?.metaDescription?.trim() ?? '';
  if (audience.length > 300 || intent.length > 300 || primaryKeyword.length > 120) return { error: 'The SEO brief contains a field that is too long' } as const;
  if (outline.length > 30 || outline.some((item) => item.length > 240)) return { error: 'Outline supports up to 30 lines of 240 characters' } as const;
  if (notes.length > 20000 || sources.length > 20 || articleBody.length > 100000) return { error: 'Research or article content exceeds the supported size' } as const;
  if (metaTitle.length > 160 || metaDescription.length > 320) return { error: 'Meta title or description is too long' } as const;

  return {
    value: {
      websiteId, title, slug, stage: stage as BlogPostRow['stage'],
      brief: { audience, intent, primaryKeyword, outline },
      research: { notes, sources },
      content: { body: articleBody, metaTitle, metaDescription },
    },
  } as const;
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

const businessCatalog = (env: Env) => env.APP_ENV === 'test' ? [...businesses, ...settingsTestBusinesses] : businesses;
const websiteCatalog = (env: Env) => env.APP_ENV === 'test' ? [...websites, ...settingsTestWebsites] : websites;

async function getBusinessWebsites(env: Env, businessId: string) {
  const catalog = byBusiness(websiteCatalog(env), businessId);
  if (!env.WEBXNI_DB) return catalog;
  const result = await env.WEBXNI_DB.prepare(
    `SELECT id, business_id, name, canonical_domain, repository_full_name, adapter, status
     FROM websites WHERE business_id = ? AND status != 'archived' ORDER BY created_at`,
  ).bind(businessId).all<{
    id: string; business_id: string; name: string; canonical_domain: string;
    repository_full_name: string; adapter: 'astro-structured' | 'static-html' | 'node-astro' | 'custom';
    status: 'active' | 'setup' | 'attention';
  }>();
  const merged = new Map(catalog.map((website) => [website.id, website]));
  for (const row of result.results) merged.set(row.id, {
    id: row.id, businessId: row.business_id, name: row.name, domain: row.canonical_domain,
    repository: row.repository_full_name, adapter: row.adapter,
    deployment: row.status === 'active' ? 'healthy' : row.status,
  });
  return [...merged.values()];
}

async function ensureTestFixtures(env: Env) {
  if (env.APP_ENV !== 'test' || !env.WEBXNI_DB) return;
  await env.WEBXNI_DB.batch([
    env.WEBXNI_DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, name, slug) VALUES ('webxni', 'WebXNI', 'webxni')",
    ),
    env.WEBXNI_DB.prepare(
      "INSERT OR IGNORE INTO users (id, email, display_name, status) VALUES ('user-webxni-admin', 'admin@example.test', 'Fictitious WebXNI Admin', 'active')",
    ),
    env.WEBXNI_DB.prepare(
      "INSERT OR IGNORE INTO memberships (id, user_id, business_id, organization_id, role) VALUES ('membership-webxni-admin', 'user-webxni-admin', NULL, 'webxni', 'webxni_admin')",
    ),
    env.WEBXNI_DB.prepare(
      `INSERT OR IGNORE INTO businesses (id, organization_id, name, slug, industry, status) VALUES
       ('demo-alpha', 'webxni', 'Fictitious Alpha Services', 'demo-alpha', 'Test Services', 'active'),
       ('demo-beta', 'webxni', 'Fictitious Beta Works', 'demo-beta', 'Test Services', 'active')`,
    ),
    env.WEBXNI_DB.prepare(
      `INSERT OR IGNORE INTO websites
       (id, business_id, name, canonical_domain, repository_full_name, adapter, cloudflare_project, status) VALUES
       ('demo-alpha-main', 'demo-alpha', 'Fictitious Alpha Site', 'alpha.example.test', 'example/fictitious-alpha', 'astro-structured', 'fixture-alpha', 'setup'),
       ('demo-alpha-secondary', 'demo-alpha', 'Fictitious Alpha Local', 'local.alpha.example.test', 'example/fictitious-alpha-local', 'astro-structured', 'fixture-alpha-local', 'setup'),
       ('demo-beta-main', 'demo-beta', 'Fictitious Beta Site', 'beta.example.test', 'example/fictitious-beta', 'astro-structured', 'fixture-beta', 'setup')`,
    ),
    ...[
      ['fixture-report-editor', 'report-editor@example.test', 'Fictitious Report Editor'],
      ['fixture-github-editor', 'github-editor@example.test', 'Fictitious GitHub Editor'],
      ['fixture-github-owner', 'github-owner@example.test', 'Fictitious GitHub Owner'],
      ['fixture-agent-editor', 'agent-editor@example.test', 'Fictitious Agent Editor'],
      ['fixture-agent-owner', 'agent-owner@example.test', 'Fictitious Agent Owner'],
      ['fixture-agent-revoked', 'agent-revoked@example.test', 'Fictitious Revoked Agent'],
    ].map(([id, email, name]) => env.WEBXNI_DB!.prepare(
      "INSERT OR IGNORE INTO users (id, email, display_name, status) VALUES (?, ?, ?, 'active')",
    ).bind(id, email, name)),
    ...[
      ['membership-report-editor', 'fixture-report-editor', 'editor'],
      ['membership-github-editor', 'fixture-github-editor', 'editor'],
      ['membership-github-owner', 'fixture-github-owner', 'business_owner'],
      ['membership-agent-editor', 'fixture-agent-editor', 'editor'],
      ['membership-agent-owner', 'fixture-agent-owner', 'business_owner'],
    ].map(([id, userId, role]) => env.WEBXNI_DB!.prepare(
      `INSERT OR IGNORE INTO memberships (id, user_id, business_id, organization_id, role)
       VALUES (?, ?, 'demo-alpha', 'webxni', ?)`,
    ).bind(id, userId, role)),
    env.WEBXNI_DB.prepare(
      `INSERT OR IGNORE INTO leads
       (id, business_id, website_id, status, source, name, email, service, message)
       VALUES ('fixture-lead-daniels', 'daniels', 'daniels-main', 'new', 'Isolated test fixture',
               'Fictitious Preview Lead', 'preview-lead@example.com', 'Synthetic verification',
               'No customer submitted this record.')`,
    ),
    env.WEBXNI_DB.prepare(
      `INSERT OR IGNORE INTO github_fixture_releases
       (id, website_id, revision_id, repository_full_name, fixture_commit_sha, previous_release_id, status, created_by)
       VALUES ('fixture-release-baseline-alpha', 'demo-alpha-main', NULL, 'example/fictitious-alpha',
               'fixture-baseline-good', NULL, 'active', 'user-webxni-admin')`,
    ),
  ]);
}

const developmentSession: Session = {
  userId: 'user-webxni-admin',
  email: 'local@webxni.test',
  displayName: 'Local WebXNI Admin',
  memberships: [{ role: 'webxni_admin', businessId: null }],
};

async function authenticate(request: Request, env: Env): Promise<Session | Response> {
  const testUserId = request.headers.get('x-webxni-test-user-id');
  if (env.APP_ENV === 'test') {
    if (!env.WEBXNI_DB) return json({ error: 'Authentication storage unavailable' }, 503);
    const result = await env.WEBXNI_DB.prepare(
      `SELECT u.id AS user_id, u.email, u.display_name, m.role, m.business_id
       FROM users u JOIN memberships m ON m.user_id = u.id
       WHERE u.id = ? AND u.status = 'active'`,
    ).bind(testUserId ?? 'user-webxni-admin').all<MembershipRow>();
    if (!result.results.length) return json({ error: 'Account access is not assigned' }, 403);
    const [first] = result.results;
    return {
      userId: first.user_id,
      email: first.email,
      displayName: first.display_name,
      memberships: result.results.map((row) => ({ role: row.role, businessId: row.business_id })),
    };
  }
  if (env.APP_ENV === 'development' && isLocal(new URL(request.url))) return developmentSession;

  const email = await accessIdentity(request, env.ACCESS_AUD);
  if (!email) return json({ error: 'Authentication required' }, 401);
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

const hasBusinessRole = (session: Session, businessId: string, roles: MembershipRow['role'][]) =>
  session.memberships.some((membership) =>
    roles.includes(membership.role) && (membership.role === 'webxni_admin' || membership.businessId === businessId),
  );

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

const leadSelect = `SELECT l.id, l.business_id, l.website_id, w.name AS website_name, l.name, l.phone,
  l.email, l.source, l.service, l.message, l.status, l.assigned_to, u.display_name AS assigned_name,
  (SELECT COUNT(*) FROM lead_notes n WHERE n.lead_id = l.id) AS note_count,
  l.created_at, l.updated_at
  FROM leads l
  JOIN websites w ON w.id = l.website_id
  LEFT JOIN users u ON u.id = l.assigned_to`;

async function getLeads(env: Env, businessId: string) {
  if (!env.WEBXNI_DB) return byBusiness(leads, businessId);
  const result = await env.WEBXNI_DB.prepare(
    `${leadSelect} WHERE l.business_id = ? AND l.status != 'archived' ORDER BY l.updated_at DESC`,
  ).bind(businessId).all<LeadRow>();
  return result.results.map(mapLead);
}

async function getLeadAssignees(env: Env, businessId: string) {
  if (!env.WEBXNI_DB) return [];
  const result = await env.WEBXNI_DB.prepare(
    `SELECT DISTINCT u.id, u.display_name AS name, m.role
     FROM users u JOIN memberships m ON m.user_id = u.id
     WHERE u.status = 'active' AND (m.business_id = ? OR m.role = 'webxni_admin')
     ORDER BY u.display_name`,
  ).bind(businessId).all<{ id: string; name: string; role: string }>();
  return result.results;
}

interface SettingsMemberRow {
  membership_id: string;
  user_id: string;
  display_name: string;
  email: string;
  role: MembershipRow['role'];
  business_id: string | null;
  created_at: string;
}

const settingsPermissions = (session: Session, businessId: string) => ({
  manageTeam: hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner']),
  manageOwners: hasBusinessRole(session, businessId, ['webxni_admin']),
  manageConnections: hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner']),
});

async function getSettingsData(env: Env, businessId: string, session: Session) {
  if (!env.WEBXNI_DB) return {
    members: [], connections: [], audit: [], permissions: settingsPermissions(session, businessId),
  };
  const [memberResult, connection, auditResult] = await Promise.all([
    env.WEBXNI_DB.prepare(
      `SELECT m.id AS membership_id, u.id AS user_id, u.display_name, u.email, m.role, m.business_id, m.created_at
       FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE u.status = 'active' AND (m.business_id = ? OR m.role = 'webxni_admin')
       ORDER BY CASE m.role WHEN 'webxni_admin' THEN 0 WHEN 'business_owner' THEN 1 ELSE 2 END, u.display_name`,
    ).bind(businessId).all<SettingsMemberRow>(),
    env.WEBXNI_DB.prepare(
      `SELECT status, public_config_json, updated_at FROM integrations
       WHERE business_id = ? AND website_id IS NULL AND provider = 'mock_oauth'
       ORDER BY updated_at DESC LIMIT 1`,
    ).bind(businessId).first<{ status: 'connected' | 'disconnected' | 'error'; public_config_json: string; updated_at: string }>(),
    env.WEBXNI_DB.prepare(
      `SELECT a.id, a.action, a.target_id, a.created_at, COALESCE(u.display_name, a.actor_id) AS actor_name
       FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.business_id = ? AND a.action LIKE 'settings.%'
       ORDER BY a.created_at DESC LIMIT 12`,
    ).bind(businessId).all<{ id: string; action: string; target_id: string | null; created_at: string; actor_name: string }>(),
  ]);
  const publicConfig = connection ? parseJsonObject(connection.public_config_json) : {};
  return {
    members: memberResult.results.map((member) => ({
      membershipId: member.membership_id,
      userId: member.user_id,
      name: member.display_name,
      email: member.business_id === null && !hasGlobalAccess(session) ? '' : member.email,
      role: member.role,
      scope: member.business_id === null ? 'global' : 'business',
      createdAt: member.created_at,
    })),
    connections: [{
      provider: 'mock_oauth' as const,
      label: 'Preview OAuth simulator',
      description: 'Test-only connection. It never contacts an external provider or stores a real token.',
      status: connection?.status ?? 'disconnected',
      accountLabel: typeof publicConfig.accountLabel === 'string' ? publicConfig.accountLabel : null,
      available: env.APP_ENV === 'test',
      updatedAt: connection?.updated_at ?? null,
    }],
    audit: auditResult.results.map((event) => ({
      id: event.id,
      action: event.action,
      actorName: event.actor_name,
      targetId: event.target_id,
      createdAt: event.created_at,
    })),
    permissions: settingsPermissions(session, businessId),
  };
}

interface PublicationWebsiteRow {
  id: string;
  name: string;
  canonical_domain: string;
  repository_full_name: string;
  production_branch: string;
}

interface PublicationRevisionRow {
  id: string;
  state: 'draft' | 'preview' | 'approved' | 'published' | 'failed' | 'rolled_back';
  summary: string;
  payload_json: string;
  created_at: string;
  fixture_commit_sha: string | null;
  target_branch: string | null;
  preview_digest: string | null;
  diff_json: string | null;
  preview_created_at: string | null;
  approval_digest: string | null;
  approved_by_name: string | null;
  approval_created_at: string | null;
}

const publicationPermissions = (env: Env, session: Session, businessId: string) => ({
  preparePreview: env.APP_ENV === 'test' && hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner', 'editor']),
  approve: env.APP_ENV === 'test' && hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner']),
  publish: env.APP_ENV === 'test' && hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner']),
  rollback: env.APP_ENV === 'test' && hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner']),
});

async function revisionDigest(revisionId: string, repository: string, payloadJson: string) {
  const input = new TextEncoder().encode(`${revisionId}\n${repository}\n${payloadJson}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function getPublicationData(env: Env, businessId: string, website: PublicationWebsiteRow, session: Session) {
  if (!env.WEBXNI_DB) return null;
  const [revisionResult, releaseResult, attemptResult, auditResult] = await Promise.all([
    env.WEBXNI_DB.prepare(
      `SELECT r.id, r.state, r.summary, r.payload_json, r.created_at,
              p.fixture_commit_sha, p.target_branch, p.revision_digest AS preview_digest,
              p.diff_json, p.created_at AS preview_created_at,
              a.revision_digest AS approval_digest, u.display_name AS approved_by_name,
              a.created_at AS approval_created_at
       FROM revisions r
       LEFT JOIN github_fixture_previews p ON p.revision_id = r.id
       LEFT JOIN github_fixture_approvals a ON a.revision_id = r.id
       LEFT JOIN users u ON u.id = a.approved_by
       WHERE r.website_id = ?
       ORDER BY r.rowid DESC LIMIT 20`,
    ).bind(website.id).all<PublicationRevisionRow>(),
    env.WEBXNI_DB.prepare(
      `SELECT id, revision_id, repository_full_name, fixture_commit_sha, previous_release_id, status, created_at
       FROM github_fixture_releases WHERE website_id = ? ORDER BY rowid DESC LIMIT 20`,
    ).bind(website.id).all<{
      id: string; revision_id: string | null; repository_full_name: string; fixture_commit_sha: string;
      previous_release_id: string | null; status: 'active' | 'superseded' | 'rolled_back'; created_at: string;
    }>(),
    env.WEBXNI_DB.prepare(
      `SELECT id, revision_id, action, status, error_message, created_at
       FROM github_fixture_attempts WHERE website_id = ? ORDER BY rowid DESC LIMIT 12`,
    ).bind(website.id).all<{
      id: string; revision_id: string | null; action: 'publish' | 'rollback';
      status: 'succeeded' | 'failed'; error_message: string | null; created_at: string;
    }>(),
    env.WEBXNI_DB.prepare(
      `SELECT a.id, a.action, a.target_id, a.created_at, COALESCE(u.display_name, a.actor_id) AS actor_name
       FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.business_id = ? AND a.action LIKE 'github_fixture.%'
         AND json_extract(a.details_json, '$.websiteId') = ?
       ORDER BY a.rowid DESC LIMIT 16`,
    ).bind(businessId, website.id).all<{
      id: string; action: string; target_id: string | null; created_at: string; actor_name: string;
    }>(),
  ]);

  const releases = releaseResult.results.map((release) => ({
    id: release.id,
    revisionId: release.revision_id,
    fixtureCommitSha: release.fixture_commit_sha,
    repository: release.repository_full_name,
    status: release.status,
    previousReleaseId: release.previous_release_id,
    createdAt: release.created_at,
  }));
  return {
    fixtureMode: true,
    adapterLabel: 'Local GitHub fixture — no remote operations',
    website: {
      id: website.id,
      name: website.name,
      domain: website.canonical_domain,
      repository: website.repository_full_name,
      productionBranch: website.production_branch,
    },
    revisions: revisionResult.results.map((revision) => ({
      id: revision.id,
      state: revision.state,
      summary: revision.summary,
      payload: JSON.parse(revision.payload_json),
      repository: website.repository_full_name,
      createdAt: revision.created_at,
      preview: revision.preview_digest ? {
        fixtureCommitSha: revision.fixture_commit_sha!,
        targetBranch: revision.target_branch!,
        revisionDigest: revision.preview_digest,
        diff: revision.diff_json ? JSON.parse(revision.diff_json) : [],
        createdAt: revision.preview_created_at!,
      } : null,
      approval: revision.approval_digest ? {
        approvedBy: revision.approved_by_name ?? 'Unknown approver',
        revisionDigest: revision.approval_digest,
        createdAt: revision.approval_created_at!,
      } : null,
    })),
    currentRelease: releases.find((release) => release.status === 'active') ?? null,
    releases,
    attempts: attemptResult.results.map((attempt) => ({
      id: attempt.id,
      action: attempt.action,
      status: attempt.status,
      revisionId: attempt.revision_id,
      errorMessage: attempt.error_message,
      createdAt: attempt.created_at,
    })),
    audit: auditResult.results.map((event) => ({
      id: event.id,
      action: event.action,
      actorName: event.actor_name,
      targetId: event.target_id,
      createdAt: event.created_at,
    })),
    permissions: publicationPermissions(env, session, businessId),
  };
}

const agentFixtureTools = {
  read_site_context: {
    label: 'Read local site context',
    description: 'Reads only the selected website record and stored Studio context.',
  },
  preview_page_change: {
    label: 'Preview a page change',
    description: 'Builds a deterministic local preview description without execution.',
  },
  propose_page_draft: {
    label: 'Propose a page draft',
    description: 'Creates reviewable draft fields; it cannot create a release or publish.',
  },
} as const;

type AgentFixtureTool = keyof typeof agentFixtureTools;

interface AgentFixtureTaskRow {
  id: string;
  business_id: string;
  website_id: string;
  website_name: string;
  requested_tool: string;
  status: 'proposed' | 'approved' | 'denied' | 'revoked';
  request_text: string;
  page_path: string;
  request_digest: string;
  proposal_json: string | null;
  proposal_digest: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

async function sha256Text(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function getAgentFixtureData(env: Env, businessId: string, websiteIdInput: string | null, session: Session) {
  if (!env.WEBXNI_DB) return null;
  const websiteResult = await env.WEBXNI_DB.prepare(
    `SELECT id, name, repository_full_name FROM websites
     WHERE business_id = ? AND status != 'archived' ORDER BY name`,
  ).bind(businessId).all<{ id: string; name: string; repository_full_name: string }>();
  const selectedWebsiteId = websiteResult.results.some((website) => website.id === websiteIdInput)
    ? websiteIdInput!
    : websiteResult.results[0]?.id ?? '';
  const [taskResult, auditResult] = await Promise.all([
    env.WEBXNI_DB.prepare(
      `SELECT t.id, t.business_id, t.website_id, w.name AS website_name, t.requested_tool,
              t.status, t.request_text, t.page_path, t.request_digest, t.proposal_json,
              t.proposal_digest, u.display_name AS reviewed_by_name, t.reviewed_at,
              t.created_at, t.updated_at
       FROM agent_fixture_tasks t
       JOIN websites w ON w.id = t.website_id AND w.business_id = t.business_id
       LEFT JOIN users u ON u.id = t.reviewed_by
       WHERE t.business_id = ? AND t.website_id = ?
       ORDER BY t.rowid DESC LIMIT 20`,
    ).bind(businessId, selectedWebsiteId).all<AgentFixtureTaskRow>(),
    env.WEBXNI_DB.prepare(
      `SELECT a.id, a.action, a.target_id, a.created_at, COALESCE(u.display_name, a.actor_id) AS actor_name
       FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.business_id = ? AND a.action LIKE 'agent_fixture.%'
         AND json_extract(a.details_json, '$.websiteId') = ?
       ORDER BY a.rowid DESC LIMIT 24`,
    ).bind(businessId, selectedWebsiteId).all<{
      id: string; action: string; target_id: string | null; created_at: string; actor_name: string;
    }>(),
  ]);
  return {
    fixtureMode: true,
    allowedTools: (Object.entries(agentFixtureTools) as Array<[AgentFixtureTool, typeof agentFixtureTools[AgentFixtureTool]]>)
      .map(([id, definition]) => ({ id, ...definition })),
    websites: websiteResult.results.map((website) => ({
      id: website.id, name: website.name, repository: website.repository_full_name,
    })),
    selectedWebsiteId,
    tasks: taskResult.results.map((task) => ({
      id: task.id,
      businessId: task.business_id,
      websiteId: task.website_id,
      websiteName: task.website_name,
      requestedTool: task.requested_tool,
      toolAllowed: Object.prototype.hasOwnProperty.call(agentFixtureTools, task.requested_tool),
      status: task.status,
      requestText: task.request_text,
      pagePath: task.page_path,
      requestDigest: task.request_digest,
      proposal: task.proposal_json ? JSON.parse(task.proposal_json) : null,
      proposalDigest: task.proposal_digest,
      reviewedBy: task.reviewed_by_name,
      reviewedAt: task.reviewed_at,
      createdAt: task.created_at,
      updatedAt: task.updated_at,
    })),
    audit: auditResult.results.map((event) => ({
      id: event.id,
      action: event.action,
      actorName: event.actor_name,
      targetId: event.target_id,
      createdAt: event.created_at,
    })),
    permissions: {
      request: hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner', 'editor']),
      review: hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner']),
      revoke: hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner']),
    },
  };
}

type ReportingProvider = 'search_console' | 'ga4';
type ReportingPeriod = '7d' | '28d' | '90d';
type ReportingState = 'connected' | 'disconnected' | 'empty' | 'stale' | 'revoked' | 'error' | 'unavailable';

const reportingDefinitions = {
  search_console: {
    label: 'Google Search Console',
    scope: 'https://www.googleapis.com/auth/webmasters.readonly',
    metrics: [
      ['clicks', 'Search clicks', 'integer', 'Clicks from Google Search results.'],
      ['impressions', 'Search impressions', 'integer', 'Times a result appeared in Google Search.'],
      ['ctr', 'Search CTR', 'percent', 'Clicks divided by impressions.'],
      ['averagePosition', 'Average position', 'decimal', 'Average topmost result position.'],
    ] as const,
  },
  ga4: {
    label: 'Google Analytics 4',
    scope: 'https://www.googleapis.com/auth/analytics.readonly',
    metrics: [
      ['activeUsers', 'Active users', 'integer', 'Distinct engaged users measured by GA4.'],
      ['sessions', 'Sessions', 'integer', 'Sessions started during the reporting period.'],
      ['eventCount', 'Events', 'integer', 'All GA4 events recorded during the period.'],
      ['keyEvents', 'Key events', 'integer', 'Events marked as key events in GA4.'],
    ] as const,
  },
};

interface ReportingRow {
  connection_id: string | null;
  status: 'connected' | 'disconnected' | 'revoked' | 'error' | null;
  last_synced_at: string | null;
  error_message: string | null;
  property_id: string | null;
  website_id: string | null;
  display_name: string | null;
  external_property_key: string | null;
  snapshot_period: ReportingPeriod | null;
  period_start: string | null;
  period_end: string | null;
  metrics_json: string | null;
  recorded_at: string | null;
}

const reportingPeriodLabels: Record<ReportingPeriod, string> = {
  '7d': 'Last 7 days',
  '28d': 'Last 28 days',
  '90d': 'Last 90 days',
};

async function getReportingData(env: Env, businessId: string, session: Session, websiteIdInput?: string | null, periodInput?: string | null) {
  if (!env.WEBXNI_DB) return null;
  const websiteResult = await env.WEBXNI_DB.prepare(
    `SELECT id, name, canonical_domain FROM websites
     WHERE business_id = ? AND status != 'archived' ORDER BY name`,
  ).bind(businessId).all<{ id: string; name: string; canonical_domain: string }>();
  const websitesForBusiness = websiteResult.results;
  const websiteId = websitesForBusiness.some((website) => website.id === websiteIdInput)
    ? websiteIdInput!
    : websitesForBusiness[0]?.id ?? '';
  const period = (['7d', '28d', '90d'].includes(periodInput ?? '') ? periodInput : '28d') as ReportingPeriod;

  const providers = await Promise.all((Object.keys(reportingDefinitions) as ReportingProvider[]).map(async (provider) => {
    const row = await env.WEBXNI_DB!.prepare(
      `SELECT c.id AS connection_id, c.status, c.last_synced_at, c.error_message,
              p.id AS property_id, p.website_id, p.display_name, p.external_property_key,
              s.period AS snapshot_period, s.period_start, s.period_end, s.metrics_json, s.recorded_at
       FROM reporting_connections c
       LEFT JOIN reporting_properties p ON p.connection_id = c.id AND p.website_id = ? AND p.active = 1
       LEFT JOIN reporting_snapshots s ON s.id = (
         SELECT latest.id FROM reporting_snapshots latest
         WHERE latest.property_id = p.id AND latest.period = ?
         ORDER BY latest.period_end DESC, latest.recorded_at DESC LIMIT 1
       )
       WHERE c.business_id = ? AND c.provider = ?`,
    ).bind(websiteId, period, businessId, provider).first<ReportingRow>();
    const definition = reportingDefinitions[provider];
    let state: ReportingState = 'disconnected';
    let stateMessage = 'No read-only provider connection is mapped to this business.';
    if (row?.status === 'revoked') {
      state = 'revoked'; stateMessage = 'Provider access was revoked. No reporting data can be refreshed.';
    } else if (row?.status === 'error') {
      state = 'error'; stateMessage = row.error_message || 'The provider returned an error while reading reporting data.';
    } else if (row?.status === 'connected' && !row.property_id) {
      state = 'unavailable'; stateMessage = 'The selected website has no mapped provider property.';
    } else if (row?.status === 'connected' && !row.metrics_json) {
      state = 'empty'; stateMessage = 'The property is mapped, but no rows exist for the selected period.';
    } else if (row?.status === 'connected' && row.recorded_at) {
      const age = Date.now() - new Date(row.recorded_at.replace(' ', 'T') + (row.recorded_at.includes('Z') ? '' : 'Z')).getTime();
      state = age > 72 * 60 * 60 * 1000 ? 'stale' : 'connected';
      stateMessage = state === 'stale'
        ? 'The last fixture snapshot is older than 72 hours.'
        : 'Fixture snapshot loaded successfully. It is not verified provider reporting.';
    }
    const metricsObject = row?.metrics_json ? parseJsonObject(row.metrics_json) : {};
    const showMetrics = state === 'connected' || state === 'stale';
    return {
      provider,
      label: definition.label,
      state,
      stateMessage,
      property: row?.property_id ? {
        websiteId: row.website_id!, displayName: row.display_name!, propertyKey: row.external_property_key!,
      } : null,
      period: showMetrics && row?.snapshot_period ? {
        key: row.snapshot_period, start: row.period_start!, end: row.period_end!, label: reportingPeriodLabels[row.snapshot_period],
      } : null,
      metrics: showMetrics && row?.metrics_json ? definition.metrics.map(([key, label, format, description]) => ({
        key, label, format, description,
        value: typeof metricsObject[key] === 'number' ? metricsObject[key] as number : 0,
      })) : [],
      lastSyncedAt: row?.last_synced_at ?? null,
      proposedReadScope: definition.scope,
    };
  }));

  return {
    fixtureMode: env.APP_ENV === 'test',
    dataLabel: env.APP_ENV === 'test' ? 'Fixture data — not verified Google reporting' : 'Provider reporting',
    websites: websitesForBusiness.map((website) => ({ id: website.id, name: website.name, domain: website.canonical_domain })),
    selectedWebsiteId: websiteId,
    selectedPeriod: period,
    providers,
    permissions: {
      read: canAccessBusiness(session, businessId),
      manageFixtures: env.APP_ENV === 'test' && hasBusinessRole(session, businessId, ['webxni_admin']),
    },
  };
}

function fixtureReportingValues(provider: ReportingProvider, period: ReportingPeriod) {
  const multiplier = period === '7d' ? 0.25 : period === '90d' ? 3.1 : 1;
  if (provider === 'search_console') return {
    clicks: Math.round(482 * multiplier), impressions: Math.round(18420 * multiplier),
    ctr: 2.62, averagePosition: 11.4,
  };
  return {
    activeUsers: Math.round(620 * multiplier), sessions: Math.round(804 * multiplier),
    eventCount: Math.round(4820 * multiplier), keyEvents: Math.round(74 * multiplier),
  };
}

const csvCell = (value: string | null) => {
  let safe = value ?? '';
  if (/^[=+\-@]/.test(safe)) safe = `'${safe}`;
  return `"${safe.replace(/"/g, '""')}"`;
};

export async function handleRequest(request: Request, env: Env = {}): Promise<Response> {
  const url = new URL(request.url);
  const seoKeywordPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/seo\/keywords$/);
  const seoAuditPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/seo\/audit$/);
  const revisionPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/websites\/([a-z0-9-]+)\/revisions$/);
  const publicationPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/websites\/([a-z0-9-]+)\/publication$/);
  const fixtureRevisionActionPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/websites\/([a-z0-9-]+)\/revisions\/([a-f0-9-]+)\/fixture-(preview|approve|publish)$/);
  const fixtureRollbackPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/websites\/([a-z0-9-]+)\/releases\/([a-f0-9-]+)\/fixture-rollback$/);
  const mediaCollectionPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/media$/);
  const mediaContentPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/media\/([a-f0-9-]+)\/content$/);
  const mediaArchivePath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/media\/([a-f0-9-]+)\/archive$/);
  const blogCollectionPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/blog\/posts$/);
  const blogItemPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/blog\/posts\/([a-f0-9-]+)$/);
  const leadNotePath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/leads\/([a-z0-9-]+)\/notes$/);
  const leadItemPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/leads\/([a-z0-9-]+)$/);
  const leadExportPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/leads\/export\.csv$/);
  const settingsPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/settings$/);
  const settingsMemberCollectionPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/settings\/members$/);
  const settingsMemberPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/settings\/members\/([a-z0-9-]+)$/);
  const settingsMemberRevokePath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/settings\/members\/([a-z0-9-]+)\/revoke$/);
  const settingsConnectionPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/settings\/connections\/(mock_oauth)\/(connect|revoke)$/);
  const reportingPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/reporting$/);
  const reportingTestStatePath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/reporting\/test-state$/);
  const agentTaskCollectionPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/agent\/tasks$/);
  const agentTaskActionPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/agent\/tasks\/([a-f0-9-]+)\/(approve|deny|revoke|fixture-apply)$/);
  const onboardingDiscoveryPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/websites\/([a-z0-9-]+)\/onboarding\/discovery$/);
  const onboardingMediaImportPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/websites\/([a-z0-9-]+)\/onboarding\/media-import$/);
  const onboardingCollectionPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/onboarding$/);
  const onboardingActionPath = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/onboarding\/([a-f0-9-]+)\/(approve|register)$/);

  if (!url.pathname.startsWith('/api/')) {
    if (!env.ASSETS) return new Response('WebXNI Studio', { headers: { 'content-type': 'text/plain' } });
    return env.ASSETS.fetch(request);
  }

  const isAllowedPost = request.method === 'POST' && (url.pathname === '/api/agent/plan' || agentTaskCollectionPath || agentTaskActionPath || seoKeywordPath || seoAuditPath || revisionPath || fixtureRevisionActionPath || fixtureRollbackPath || mediaCollectionPath || mediaArchivePath || blogCollectionPath || blogItemPath || leadItemPath || leadNotePath || settingsMemberCollectionPath || settingsMemberPath || settingsMemberRevokePath || settingsConnectionPath || reportingTestStatePath || onboardingMediaImportPath || onboardingCollectionPath || onboardingActionPath);
  if (request.method !== 'GET' && !isAllowedPost) {
    return json({ error: 'Method not allowed' }, 405);
  }

  if (url.pathname === '/api/health') {
    return json({
      ok: true,
      service: 'webxni-studio',
      environment: env.APP_ENV ?? 'unconfigured',
      dependencies: {
        database: Boolean(env.WEBXNI_DB),
        media: Boolean(env.MEDIA),
      },
    });
  }

  const local = isLocal(url);
  if ((env.APP_ENV === 'test' || env.APP_ENV === 'development') && !local) {
    return json({ error: 'Authentication required' }, 401);
  }
  if (request.method === 'POST') {
    const origin = request.headers.get('origin');
    if ((origin && origin !== url.origin) || request.headers.get('sec-fetch-site') === 'cross-site' ||
        (!local && !origin)) return json({ error: 'Same-origin request required' }, 403);
  }
  await ensureTestFixtures(env);

  const session = await authenticate(request, env);
  if (session instanceof Response) return session;

  if (url.pathname === '/api/session') return json({ session });

  if (url.pathname === '/api/businesses') {
    const catalog = businessCatalog(env);
    const allowedBusinesses = hasGlobalAccess(session)
      ? catalog
      : catalog.filter((business) => canAccessBusiness(session, business.id));
    return json({ businesses: allowedBusinesses });
  }

  if (onboardingCollectionPath || onboardingActionPath) {
    const businessId = (onboardingCollectionPath ?? onboardingActionPath)![1];
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (!businessCatalog(env).some((business) => business.id === businessId)) return json({ error: 'Business not found' }, 404);
    if (!env.WEBXNI_DB) return json({ error: 'Onboarding storage unavailable' }, 503);
    const readDrafts = async () => {
      const result = await env.WEBXNI_DB!.prepare(
        `SELECT id, business_id, name, canonical_domain, repository_full_name, production_branch,
                adapter, state, website_id, created_at, approved_at
         FROM website_onboarding_drafts WHERE business_id = ? ORDER BY created_at DESC`,
      ).bind(businessId).all<{
        id: string; business_id: string; name: string; canonical_domain: string; repository_full_name: string | null;
        production_branch: string; adapter: 'astro-structured' | 'static-html' | 'node-astro' | 'custom';
        state: 'draft' | 'approved' | 'registered' | 'rejected'; website_id: string | null;
        created_at: string; approved_at: string | null;
      }>();
      return result.results.map((row) => ({
        id: row.id, businessId: row.business_id, name: row.name, canonicalDomain: row.canonical_domain,
        repository: row.repository_full_name, productionBranch: row.production_branch, adapter: row.adapter,
        state: row.state, websiteId: row.website_id, createdAt: row.created_at, approvedAt: row.approved_at,
      }));
    };

    if (onboardingCollectionPath && request.method === 'GET') return json({ drafts: await readDrafts() });
    if (onboardingCollectionPath) {
      const body = (await request.json().catch(() => null)) as {
        name?: string; canonicalDomain?: string; repository?: string | null;
        productionBranch?: string; adapter?: 'astro-structured' | 'static-html' | 'node-astro' | 'custom';
      } | null;
      const name = body?.name?.trim() ?? '';
      const canonicalDomain = body?.canonicalDomain?.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '') ?? '';
      const repository = body?.repository?.trim() || null;
      const productionBranch = body?.productionBranch?.trim() || 'main';
      const adapters = ['astro-structured', 'static-html', 'node-astro', 'custom'] as const;
      if (name.length < 2 || name.length > 100) return json({ error: 'Website name must be between 2 and 100 characters' }, 400);
      if (!/^[a-z0-9.-]+$/.test(canonicalDomain) || !canonicalDomain.includes('.') || canonicalDomain.length > 253) return json({ error: 'Enter a valid canonical domain' }, 400);
      if (repository && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) return json({ error: 'Repository must use owner/name format' }, 400);
      if (!/^[A-Za-z0-9._/-]{1,100}$/.test(productionBranch)) return json({ error: 'Enter a valid production branch' }, 400);
      if (!body?.adapter || !adapters.includes(body.adapter)) return json({ error: 'Choose a supported website adapter' }, 400);
      const draftId = crypto.randomUUID();
      try {
        await env.WEBXNI_DB.batch([
          env.WEBXNI_DB.prepare(
            `INSERT INTO website_onboarding_drafts
             (id, business_id, name, canonical_domain, repository_full_name, production_branch, adapter, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(draftId, businessId, name, canonicalDomain, repository, productionBranch, body.adapter, session.userId),
          env.WEBXNI_DB.prepare(
            `INSERT INTO audit_events
             (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
             VALUES (?, 'webxni', ?, ?, 'user', 'onboarding.create', 'website_onboarding', ?, ?)`,
          ).bind(crypto.randomUUID(), businessId, session.userId, draftId, JSON.stringify({ canonicalDomain, repository })),
        ]);
      } catch { return json({ error: 'This domain already has an onboarding record' }, 409); }
      return json({ drafts: await readDrafts() }, 201);
    }

    if (!hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner'])) return json({ error: 'Onboarding approval permission denied' }, 403);
    const [, , draftId, action] = onboardingActionPath!;
    const draft = await env.WEBXNI_DB.prepare(
      `SELECT id, name, canonical_domain, repository_full_name, production_branch, adapter, state
       FROM website_onboarding_drafts WHERE id = ? AND business_id = ?`,
    ).bind(draftId, businessId).first<{
      id: string; name: string; canonical_domain: string; repository_full_name: string | null;
      production_branch: string; adapter: 'astro-structured' | 'static-html' | 'node-astro' | 'custom'; state: string;
    }>();
    if (!draft) return json({ error: 'Onboarding draft not found' }, 404);
    if (action === 'approve') {
      if (draft.state !== 'draft') return json({ error: 'Only a draft can be approved' }, 409);
      await env.WEBXNI_DB.batch([
        env.WEBXNI_DB.prepare(
          `UPDATE website_onboarding_drafts SET state = 'approved', approved_by = ?, approved_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        ).bind(session.userId, draft.id),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id)
           VALUES (?, 'webxni', ?, ?, 'user', 'onboarding.approve', 'website_onboarding', ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, draft.id),
      ]);
      return json({ drafts: await readDrafts() });
    }
    if (draft.state !== 'approved') return json({ error: 'Approve this onboarding draft before registration' }, 409);
    if (!draft.repository_full_name) return json({ error: 'A verified repository is required before registration' }, 409);
    const websiteId = `${businessId}-${crypto.randomUUID().slice(0, 8)}`;
    try {
      await env.WEBXNI_DB.batch([
        env.WEBXNI_DB.prepare(
          `INSERT INTO websites
           (id, business_id, name, canonical_domain, repository_full_name, production_branch, adapter, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'setup')`,
        ).bind(websiteId, businessId, draft.name, draft.canonical_domain, draft.repository_full_name, draft.production_branch, draft.adapter),
        env.WEBXNI_DB.prepare(
          `UPDATE website_onboarding_drafts SET state = 'registered', website_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        ).bind(websiteId, draft.id),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, ?, 'user', 'onboarding.register', 'website', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, websiteId, JSON.stringify({ onboardingId: draft.id, repository: draft.repository_full_name })),
      ]);
    } catch { return json({ error: 'Website registration conflicted with an existing domain or identifier' }, 409); }
    return json({ drafts: await readDrafts(), websiteId }, 201);
  }

  if (onboardingDiscoveryPath || onboardingMediaImportPath) {
    const [, businessId, websiteId] = (onboardingDiscoveryPath ?? onboardingMediaImportPath)!;
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    const website = (await getBusinessWebsites(env, businessId)).find((candidate) => candidate.id === websiteId);
    if (!website) return json({ error: 'Website not found for this business' }, 404);
    if (onboardingMediaImportPath) {
      if (!env.WEBXNI_DB || !env.MEDIA) return json({ error: 'Media import storage unavailable' }, 503);
      const body = (await request.json().catch(() => null)) as { sourceUrl?: string; altText?: string } | null;
      const sourceUrl = body?.sourceUrl?.trim() ?? '';
      const altText = body?.altText?.trim() ?? '';
      if (!sourceUrl) return json({ error: 'Choose a discovered image to import' }, 400);
      if (altText.length < 3 || altText.length > 240) return json({ error: 'Images require alt text between 3 and 240 characters' }, 400);
      try {
        const imported = await fetchImportableImage({ website, sourceUrl, fetcher: env.SITE_FETCH ?? fetch });
        const assetId = crypto.randomUUID();
        const safeFilename = imported.filename.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'imported-image';
        const key = `${businessId}/${new Date().toISOString().slice(0, 10)}/${assetId}-${safeFilename}`;
        await env.MEDIA.put(key, imported.body, {
          httpMetadata: { contentType: imported.mimeType },
          customMetadata: { businessId, assetId, uploadedBy: session.userId, source: 'onboarding-import' },
        });
        const metadata = { originalName: imported.filename, sourceUrl: imported.finalUrl, websiteId, importMode: 'reviewed' };
        try {
          await env.WEBXNI_DB.batch([
            env.WEBXNI_DB.prepare(
              `INSERT INTO media_assets
               (id, business_id, uploaded_by, r2_key, media_type, filename, mime_type, bytes, alt_text, metadata_json)
               VALUES (?, ?, ?, ?, 'image', ?, ?, ?, ?, ?)`,
            ).bind(assetId, businessId, session.userId, key, imported.filename, imported.mimeType, imported.bytes, altText, JSON.stringify(metadata)),
            env.WEBXNI_DB.prepare(
              `INSERT INTO audit_events
               (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
               VALUES (?, 'webxni', ?, ?, 'user', 'media.import', 'media_asset', ?, ?)`,
            ).bind(crypto.randomUUID(), businessId, session.userId, assetId, JSON.stringify({ websiteId, sourceUrl: imported.finalUrl, bytes: imported.bytes })),
          ]);
        } catch (error) { await env.MEDIA.delete(key); throw error; }
        return json({ asset: {
          id: assetId, mediaType: 'image', filename: imported.filename, mimeType: imported.mimeType,
          bytes: imported.bytes, altText, metadata, createdAt: new Date().toISOString(),
          contentUrl: `/api/businesses/${businessId}/media/${assetId}/content`,
        } }, 201);
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : 'Image import failed safely' }, 400);
      }
    }
    try {
      const discovery = await discoverExistingWebsite({
        website,
        fetcher: env.SITE_FETCH ?? fetch,
      });
      return json({ discovery });
    } catch {
      return json({ error: 'Public website discovery failed safely' }, 502);
    }
  }

  if (seoKeywordPath) {
    const businessId = seoKeywordPath[1];
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (!businessCatalog(env).some((business) => business.id === businessId)) return json({ error: 'Business not found' }, 404);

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
    if (!businessCatalog(env).some((business) => business.id === businessId)) return json({ error: 'Business not found' }, 404);
    if (!env.WEBXNI_DB) return json({ error: 'SEO storage unavailable' }, 503);
    const run = await runSeoAudits(env, { businessId, runType: 'manual' });
    const insights = await getSeoInsights(env, businessId);
    return json({ run, insights });
  }

  if (publicationPath || fixtureRevisionActionPath || fixtureRollbackPath) {
    const match = publicationPath ?? fixtureRevisionActionPath ?? fixtureRollbackPath!;
    const [, businessId, websiteId] = match;
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (env.APP_ENV !== 'test') {
      return json({ error: 'The GitHub fixture adapter is available only in an isolated test preview' }, 403);
    }
    if (!env.WEBXNI_DB) return json({ error: 'Publication storage unavailable' }, 503);
    const website = await env.WEBXNI_DB.prepare(
      `SELECT id, name, canonical_domain, repository_full_name, production_branch
       FROM websites WHERE id = ? AND business_id = ?`,
    ).bind(websiteId, businessId).first<PublicationWebsiteRow>();
    if (!website) return json({ error: 'Website not found for this business' }, 404);

    if (publicationPath) {
      const data = await getPublicationData(env, businessId, website, session);
      return json(data);
    }

    if (fixtureRevisionActionPath) {
      const revisionId = fixtureRevisionActionPath[3];
      const action = fixtureRevisionActionPath[4] as 'preview' | 'approve' | 'publish';
      if (action === 'preview' && !hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner', 'editor'])) {
        return json({ error: 'Preview permission denied' }, 403);
      }
      if (action !== 'preview' && !hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner'])) {
        return json({ error: action === 'approve' ? 'Approval permission denied' : 'Publication permission denied' }, 403);
      }
      const revision = await env.WEBXNI_DB.prepare(
        `SELECT r.rowid AS revision_order, r.id, r.state, r.summary, r.payload_json,
                p.revision_digest AS preview_digest, p.fixture_commit_sha,
                a.revision_digest AS approval_digest
         FROM revisions r
         LEFT JOIN github_fixture_previews p ON p.revision_id = r.id
         LEFT JOIN github_fixture_approvals a ON a.revision_id = r.id
         WHERE r.id = ? AND r.website_id = ?`,
      ).bind(revisionId, websiteId).first<{
        revision_order: number; id: string; state: string; summary: string; payload_json: string;
        preview_digest: string | null; fixture_commit_sha: string | null; approval_digest: string | null;
      }>();
      if (!revision) return json({ error: 'Revision not found for this website' }, 404);
      const digest = await revisionDigest(revision.id, website.repository_full_name, revision.payload_json);

      if (action === 'preview') {
        if (['published', 'rolled_back'].includes(revision.state)) {
          return json({ error: 'Published history cannot be rebuilt as a new fixture preview' }, 409);
        }
        const payload = parseJsonObject(revision.payload_json);
        const fields = parseJsonObject(typeof payload.fields === 'object' ? JSON.stringify(payload.fields) : '{}');
        const diff = [
          { field: 'Page path', before: '(repository baseline)', after: typeof payload.pagePath === 'string' ? payload.pagePath : '' },
          { field: 'Page title', before: '(repository baseline)', after: typeof fields.pageTitle === 'string' ? fields.pageTitle : '' },
          { field: 'Meta description', before: '(repository baseline)', after: typeof fields.metaDescription === 'string' ? fields.metaDescription : '' },
          { field: 'Primary headline', before: '(repository baseline)', after: typeof fields.headline === 'string' ? fields.headline : '' },
        ].filter((item) => item.after);
        const fixtureCommitSha = `fixture-${digest.slice(0, 12)}`;
        await env.WEBXNI_DB.batch([
          env.WEBXNI_DB.prepare('DELETE FROM github_fixture_approvals WHERE revision_id = ?').bind(revision.id),
          env.WEBXNI_DB.prepare(
            `INSERT INTO github_fixture_previews
             (revision_id, repository_full_name, target_branch, revision_digest, fixture_commit_sha, diff_json, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(revision_id) DO UPDATE SET
               repository_full_name = excluded.repository_full_name,
               target_branch = excluded.target_branch,
               revision_digest = excluded.revision_digest,
               fixture_commit_sha = excluded.fixture_commit_sha,
               diff_json = excluded.diff_json,
               created_by = excluded.created_by,
               created_at = CURRENT_TIMESTAMP`,
          ).bind(revision.id, website.repository_full_name, website.production_branch, digest, fixtureCommitSha, JSON.stringify(diff), session.userId),
          env.WEBXNI_DB.prepare("UPDATE revisions SET state = 'preview', preview_url = ?, commit_sha = ? WHERE id = ?")
            .bind(`https://preview.invalid/${businessId}/${websiteId}/${revision.id}`, fixtureCommitSha, revision.id),
          env.WEBXNI_DB.prepare(
            `INSERT INTO audit_events
             (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
             VALUES (?, 'webxni', ?, ?, 'user', 'github_fixture.preview', 'revision', ?, ?)`,
          ).bind(crypto.randomUUID(), businessId, session.userId, revision.id, JSON.stringify({ websiteId, repository: website.repository_full_name, digest })),
        ]);
        return json(await getPublicationData(env, businessId, website, session));
      }

      if (!revision.preview_digest || revision.preview_digest !== digest) {
        return json({ error: 'Build a preview for this exact revision before approval' }, 409);
      }

      if (action === 'approve') {
        await env.WEBXNI_DB.batch([
          env.WEBXNI_DB.prepare(
            `INSERT INTO github_fixture_approvals (id, revision_id, revision_digest, approved_by)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(revision_id) DO UPDATE SET
               revision_digest = excluded.revision_digest,
               approved_by = excluded.approved_by,
               created_at = CURRENT_TIMESTAMP`,
          ).bind(crypto.randomUUID(), revision.id, digest, session.userId),
          env.WEBXNI_DB.prepare("UPDATE revisions SET state = 'approved' WHERE id = ?").bind(revision.id),
          env.WEBXNI_DB.prepare(
            `INSERT INTO audit_events
             (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
             VALUES (?, 'webxni', ?, ?, 'user', 'github_fixture.approval', 'revision', ?, ?)`,
          ).bind(crypto.randomUUID(), businessId, session.userId, revision.id, JSON.stringify({ websiteId, repository: website.repository_full_name, digest })),
        ]);
        return json(await getPublicationData(env, businessId, website, session));
      }

      if (!revision.approval_digest || revision.approval_digest !== digest || revision.state !== 'approved') {
        return json({ error: 'Publication requires approval of this exact revision' }, 409);
      }
      const newerRevision = await env.WEBXNI_DB.prepare(
        'SELECT id FROM revisions WHERE website_id = ? AND rowid > ? ORDER BY rowid DESC LIMIT 1',
      ).bind(websiteId, revision.revision_order).first<{ id: string }>();
      if (newerRevision) {
        return json({ error: 'A newer draft exists. Preview and approve the latest revision before publication' }, 409);
      }
      const currentRelease = await env.WEBXNI_DB.prepare(
        "SELECT id FROM github_fixture_releases WHERE website_id = ? AND status = 'active'",
      ).bind(websiteId).first<{ id: string }>();
      const body = (await request.json().catch(() => null)) as { simulateFailure?: boolean } | null;
      if (body?.simulateFailure === true) {
        const attemptId = crypto.randomUUID();
        const errorMessage = 'Controlled fixture failure: remote publication was not attempted.';
        await env.WEBXNI_DB.batch([
          env.WEBXNI_DB.prepare(
            `INSERT INTO github_fixture_attempts
             (id, website_id, revision_id, action, status, from_release_id, actor_id, error_message)
             VALUES (?, ?, ?, 'publish', 'failed', ?, ?, ?)`,
          ).bind(attemptId, websiteId, revision.id, currentRelease?.id ?? null, session.userId, errorMessage),
          env.WEBXNI_DB.prepare(
            `INSERT INTO audit_events
             (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
             VALUES (?, 'webxni', ?, ?, 'user', 'github_fixture.publication_failed', 'revision', ?, ?)`,
          ).bind(crypto.randomUUID(), businessId, session.userId, revision.id, JSON.stringify({ websiteId, repository: website.repository_full_name, preservedReleaseId: currentRelease?.id ?? null })),
        ]);
        return json({ ...(await getPublicationData(env, businessId, website, session))!, outcome: 'failed' });
      }

      const releaseId = crypto.randomUUID();
      const attemptId = crypto.randomUUID();
      const statements = [];
      if (currentRelease) {
        statements.push(env.WEBXNI_DB.prepare("UPDATE github_fixture_releases SET status = 'superseded' WHERE id = ?").bind(currentRelease.id));
      }
      statements.push(
        env.WEBXNI_DB.prepare(
          `INSERT INTO github_fixture_releases
           (id, website_id, revision_id, repository_full_name, fixture_commit_sha, previous_release_id, status, created_by)
           VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`,
        ).bind(releaseId, websiteId, revision.id, website.repository_full_name, revision.fixture_commit_sha!, currentRelease?.id ?? null, session.userId),
        env.WEBXNI_DB.prepare(
          `INSERT INTO github_fixture_attempts
           (id, website_id, revision_id, action, status, from_release_id, to_release_id, actor_id)
           VALUES (?, ?, ?, 'publish', 'succeeded', ?, ?, ?)`,
        ).bind(attemptId, websiteId, revision.id, currentRelease?.id ?? null, releaseId, session.userId),
        env.WEBXNI_DB.prepare("UPDATE revisions SET state = 'published', published_at = CURRENT_TIMESTAMP WHERE id = ?").bind(revision.id),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, ?, 'user', 'github_fixture.publication', 'release', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, releaseId, JSON.stringify({ websiteId, repository: website.repository_full_name, revisionId: revision.id, previousReleaseId: currentRelease?.id ?? null })),
      );
      await env.WEBXNI_DB.batch(statements);
      return json({ ...(await getPublicationData(env, businessId, website, session))!, outcome: 'published' });
    }

    if (!hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner'])) {
      return json({ error: 'Rollback permission denied' }, 403);
    }
    const releaseId = fixtureRollbackPath![3];
    const release = await env.WEBXNI_DB.prepare(
      `SELECT id, revision_id, previous_release_id FROM github_fixture_releases
       WHERE id = ? AND website_id = ? AND status = 'active'`,
    ).bind(releaseId, websiteId).first<{ id: string; revision_id: string | null; previous_release_id: string | null }>();
    if (!release) return json({ error: 'Active release not found for this website' }, 404);
    if (!release.previous_release_id) return json({ error: 'No prior good fixture release is available for rollback' }, 409);
    const priorRelease = await env.WEBXNI_DB.prepare(
      'SELECT id FROM github_fixture_releases WHERE id = ? AND website_id = ?',
    ).bind(release.previous_release_id, websiteId).first<{ id: string }>();
    if (!priorRelease) return json({ error: 'Prior fixture release is unavailable' }, 409);
    const attemptId = crypto.randomUUID();
    const statements = [
      env.WEBXNI_DB.prepare("UPDATE github_fixture_releases SET status = 'rolled_back', rolled_back_at = CURRENT_TIMESTAMP WHERE id = ?").bind(release.id),
      env.WEBXNI_DB.prepare("UPDATE github_fixture_releases SET status = 'active' WHERE id = ?").bind(priorRelease.id),
      env.WEBXNI_DB.prepare(
        `INSERT INTO github_fixture_attempts
         (id, website_id, revision_id, action, status, from_release_id, to_release_id, actor_id)
         VALUES (?, ?, ?, 'rollback', 'succeeded', ?, ?, ?)`,
      ).bind(attemptId, websiteId, release.revision_id, release.id, priorRelease.id, session.userId),
      env.WEBXNI_DB.prepare(
        `INSERT INTO audit_events
         (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
         VALUES (?, 'webxni', ?, ?, 'user', 'github_fixture.rollback', 'release', ?, ?)`,
      ).bind(crypto.randomUUID(), businessId, session.userId, release.id, JSON.stringify({ websiteId, repository: website.repository_full_name, restoredReleaseId: priorRelease.id })),
    ];
    if (release.revision_id) {
      statements.push(env.WEBXNI_DB.prepare("UPDATE revisions SET state = 'rolled_back' WHERE id = ?").bind(release.revision_id));
    }
    await env.WEBXNI_DB.batch(statements);
    return json(await getPublicationData(env, businessId, website, session));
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
      visualBlocks?: Array<{ id?: string; type?: string; heading?: string; body?: string }>;
    } | null;
    const pagePath = body?.pagePath?.trim();
    const pageTitle = body?.pageTitle?.trim();
    const metaDescription = body?.metaDescription?.trim() ?? '';
    const headline = body?.headline?.trim() ?? '';
    const summary = body?.summary?.trim();
    const visualBlocks = body?.visualBlocks ?? [];
    if (!pagePath || !pagePath.startsWith('/') || pagePath.length > 200) {
      return json({ error: 'Page path must start with / and be 200 characters or fewer' }, 400);
    }
    if (!pageTitle || pageTitle.length > 160) return json({ error: 'Page title is required and must be 160 characters or fewer' }, 400);
    if (metaDescription.length > 320) return json({ error: 'Meta description must be 320 characters or fewer' }, 400);
    if (headline.length > 200) return json({ error: 'Headline must be 200 characters or fewer' }, 400);
    if (!summary || summary.length < 5 || summary.length > 300) return json({ error: 'Change summary must be between 5 and 300 characters' }, 400);
    if (!Array.isArray(visualBlocks) || visualBlocks.length > 12) return json({ error: 'Visual drafts support up to 12 sections' }, 400);
    const normalizedBlocks = visualBlocks.map((block) => ({
      id: typeof block.id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(block.id) ? block.id : crypto.randomUUID(),
      type: block.type,
      heading: block.heading?.trim() ?? '',
      body: block.body?.trim() ?? '',
    }));
    if (normalizedBlocks.some((block) => !['text', 'cta'].includes(block.type ?? '') || block.heading.length < 1 || block.heading.length > 120 || block.body.length < 1 || block.body.length > 500)) {
      return json({ error: 'Every visual section requires a supported type, heading and body within the allowed limits' }, 400);
    }

    const revisionId = crypto.randomUUID();
    const payload = {
      kind: 'page-content',
      pagePath,
      fields: { pageTitle, metaDescription, headline },
      visualBlocks: normalizedBlocks,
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

  if (mediaContentPath) {
    const [, businessId, assetId] = mediaContentPath;
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (!env.WEBXNI_DB || !env.MEDIA) return json({ error: 'Media storage unavailable' }, 503);
    const asset = await env.WEBXNI_DB.prepare(
      `SELECT r2_key, mime_type, filename FROM media_assets
       WHERE id = ? AND business_id = ? AND status = 'active'`,
    ).bind(assetId, businessId).first<{ r2_key: string; mime_type: string; filename: string }>();
    if (!asset) return json({ error: 'Media asset not found' }, 404);
    const object = await env.MEDIA.get(asset.r2_key);
    if (!object) return json({ error: 'Media object not found' }, 404);
    return new Response(object.body, {
      headers: {
        'cache-control': 'private, max-age=300',
        'content-type': asset.mime_type,
        'content-disposition': `inline; filename="${asset.filename.replace(/["\\]/g, '_')}"`,
        'etag': object.httpEtag,
        'x-content-type-options': 'nosniff',
        'x-robots-tag': 'noindex,nofollow',
      },
    });
  }

  if (mediaArchivePath) {
    const [, businessId, assetId] = mediaArchivePath;
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (!env.WEBXNI_DB) return json({ error: 'Media storage unavailable' }, 503);
    const asset = await env.WEBXNI_DB.prepare(
      `SELECT id FROM media_assets WHERE id = ? AND business_id = ? AND status = 'active'`,
    ).bind(assetId, businessId).first<{ id: string }>();
    if (!asset) return json({ error: 'Media asset not found' }, 404);
    await env.WEBXNI_DB.batch([
      env.WEBXNI_DB.prepare(
        `UPDATE media_assets SET status = 'archived', archived_at = CURRENT_TIMESTAMP WHERE id = ?`,
      ).bind(assetId),
      env.WEBXNI_DB.prepare(
        `INSERT INTO audit_events
         (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id)
         VALUES (?, 'webxni', ?, ?, 'user', 'media.archive', 'media_asset', ?)`,
      ).bind(crypto.randomUUID(), businessId, session.userId, assetId),
    ]);
    return json({ archived: true, assetId });
  }

  if (mediaCollectionPath) {
    const businessId = mediaCollectionPath[1];
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (!env.WEBXNI_DB || !env.MEDIA) return json({ error: 'Media storage unavailable' }, 503);

    if (request.method === 'GET') {
      const result = await env.WEBXNI_DB.prepare(
        `SELECT id, media_type, filename, mime_type, bytes, alt_text, metadata_json, created_at
         FROM media_assets
         WHERE business_id = ? AND status = 'active'
         ORDER BY created_at DESC`,
      ).bind(businessId).all<{
        id: string; media_type: string; filename: string; mime_type: string; bytes: number;
        alt_text: string | null; metadata_json: string; created_at: string;
      }>();
      return json({ assets: result.results.map((asset) => ({
        id: asset.id,
        mediaType: asset.media_type,
        filename: asset.filename,
        mimeType: asset.mime_type,
        bytes: asset.bytes,
        altText: asset.alt_text,
        metadata: JSON.parse(asset.metadata_json),
        createdAt: asset.created_at,
        contentUrl: `/api/businesses/${businessId}/media/${asset.id}/content`,
      })) });
    }

    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    const altText = form?.get('altText');
    if (!(file instanceof File)) return json({ error: 'Choose a file to upload' }, 400);
    if (file.size === 0 || file.size > 20 * 1024 * 1024) return json({ error: 'File must be between 1 byte and 20 MB' }, 400);
    const allowedTypes: Record<string, 'image' | 'video' | 'document'> = {
      'image/jpeg': 'image',
      'image/png': 'image',
      'image/webp': 'image',
      'image/avif': 'image',
      'image/gif': 'image',
      'video/mp4': 'video',
      'video/webm': 'video',
      'application/pdf': 'document',
    };
    const mediaType = allowedTypes[file.type];
    if (!mediaType) return json({ error: 'Supported formats: JPG, PNG, WebP, AVIF, GIF, MP4, WebM and PDF' }, 400);
    const normalizedAltText = typeof altText === 'string' ? altText.trim() : '';
    if (mediaType === 'image' && (normalizedAltText.length < 3 || normalizedAltText.length > 240)) {
      return json({ error: 'Images require alt text between 3 and 240 characters' }, 400);
    }

    const assetId = crypto.randomUUID();
    const safeFilename = file.name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'upload';
    const key = `${businessId}/${new Date().toISOString().slice(0, 10)}/${assetId}-${safeFilename}`;
    await env.MEDIA.put(key, file.stream(), {
      httpMetadata: { contentType: file.type },
      customMetadata: { businessId, assetId, uploadedBy: session.userId },
    });
    try {
      await env.WEBXNI_DB.batch([
        env.WEBXNI_DB.prepare(
          `INSERT INTO media_assets
           (id, business_id, uploaded_by, r2_key, media_type, filename, mime_type, bytes, alt_text, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(assetId, businessId, session.userId, key, mediaType, file.name, file.type, file.size, normalizedAltText || null, JSON.stringify({ originalName: file.name })),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, ?, 'user', 'media.upload', 'media_asset', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, assetId, JSON.stringify({ filename: file.name, bytes: file.size })),
      ]);
    } catch (error) {
      await env.MEDIA.delete(key);
      throw error;
    }
    return json({
      asset: {
        id: assetId,
        mediaType,
        filename: file.name,
        mimeType: file.type,
        bytes: file.size,
        altText: normalizedAltText || null,
        metadata: { originalName: file.name },
        createdAt: new Date().toISOString(),
        contentUrl: `/api/businesses/${businessId}/media/${assetId}/content`,
      },
    }, 201);
  }

  if (blogCollectionPath || blogItemPath) {
    const businessId = (blogCollectionPath ?? blogItemPath)![1];
    const postId = blogItemPath?.[2];
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (!businessCatalog(env).some((business) => business.id === businessId)) return json({ error: 'Business not found' }, 404);
    if (!env.WEBXNI_DB) return json({ error: 'Blog storage unavailable' }, 503);

    if (request.method === 'GET') {
      if (postId) {
        const row = await env.WEBXNI_DB.prepare(
          `SELECT p.id, w.business_id, p.website_id, w.name AS website_name, p.title, p.slug,
                  p.stage, p.brief_json, p.research_json, p.content_json, p.updated_at
           FROM blog_posts p JOIN websites w ON w.id = p.website_id
           WHERE p.id = ? AND w.business_id = ? AND p.stage IN ('idea', 'research', 'draft', 'review')`,
        ).bind(postId, businessId).first<BlogPostRow>();
        return row ? json({ post: mapBlogPost(row) }) : json({ error: 'Blog post not found' }, 404);
      }
      return json({ posts: await getBlogPosts(env, businessId) });
    }

    const parsed = validateBlogPostInput(await request.json().catch(() => null) as BlogPostInput | null);
    if ('error' in parsed) return json({ error: parsed.error }, 400);
    const input = parsed.value;
    const website = await env.WEBXNI_DB.prepare(
      'SELECT id, name FROM websites WHERE id = ? AND business_id = ?',
    ).bind(input.websiteId, businessId).first<{ id: string; name: string }>();
    if (!website) return json({ error: 'Website not found for this business' }, 404);

    if (postId) {
      const existing = await env.WEBXNI_DB.prepare(
        `SELECT p.id FROM blog_posts p JOIN websites w ON w.id = p.website_id
         WHERE p.id = ? AND w.business_id = ? AND p.stage IN ('idea', 'research', 'draft', 'review')`,
      ).bind(postId, businessId).first<{ id: string }>();
      if (!existing) return json({ error: 'Blog post not found' }, 404);
      try {
        await env.WEBXNI_DB.batch([
          env.WEBXNI_DB.prepare(
            `UPDATE blog_posts SET website_id = ?, title = ?, slug = ?, stage = ?, brief_json = ?,
             research_json = ?, content_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          ).bind(input.websiteId, input.title, input.slug, input.stage, JSON.stringify(input.brief), JSON.stringify(input.research), JSON.stringify(input.content), postId),
          env.WEBXNI_DB.prepare(
            `INSERT INTO audit_events
             (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
             VALUES (?, 'webxni', ?, ?, 'user', 'blog.post.update', 'blog_post', ?, ?)`,
          ).bind(crypto.randomUUID(), businessId, session.userId, postId, JSON.stringify({ websiteId: input.websiteId, stage: input.stage })),
        ]);
      } catch {
        return json({ error: 'This slug is already used by another article on the selected website' }, 409);
      }
      const updated = await env.WEBXNI_DB.prepare(
        `SELECT p.id, w.business_id, p.website_id, w.name AS website_name, p.title, p.slug,
                p.stage, p.brief_json, p.research_json, p.content_json, p.updated_at
         FROM blog_posts p JOIN websites w ON w.id = p.website_id WHERE p.id = ?`,
      ).bind(postId).first<BlogPostRow>();
      return json({ post: mapBlogPost(updated!) });
    }

    const id = crypto.randomUUID();
    try {
      await env.WEBXNI_DB.batch([
        env.WEBXNI_DB.prepare(
          `INSERT INTO blog_posts
           (id, website_id, author_id, title, slug, stage, brief_json, research_json, content_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(id, input.websiteId, session.userId, input.title, input.slug, input.stage, JSON.stringify(input.brief), JSON.stringify(input.research), JSON.stringify(input.content)),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, ?, 'user', 'blog.post.create', 'blog_post', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, id, JSON.stringify({ websiteId: input.websiteId, stage: input.stage })),
      ]);
    } catch {
      return json({ error: 'This slug is already used by another article on the selected website' }, 409);
    }
    return json({ post: mapBlogPost({
      id, business_id: businessId, website_id: website.id, website_name: website.name,
      title: input.title, slug: input.slug, stage: input.stage,
      brief_json: JSON.stringify(input.brief), research_json: JSON.stringify(input.research),
      content_json: JSON.stringify(input.content), updated_at: new Date().toISOString(),
    }) }, 201);
  }

  if (leadExportPath || leadItemPath || leadNotePath) {
    const matchPath = leadExportPath ?? leadItemPath ?? leadNotePath;
    const businessId = matchPath![1];
    const leadId = leadItemPath?.[2] ?? leadNotePath?.[2];
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (!businessCatalog(env).some((business) => business.id === businessId)) return json({ error: 'Business not found' }, 404);
    if (!env.WEBXNI_DB) return json({ error: 'Lead storage unavailable' }, 503);

    if (leadExportPath) {
      if (!hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner'])) {
        return json({ error: 'Lead export requires owner or WebXNI administrator access' }, 403);
      }
      const rows = await getLeads(env, businessId);
      const columns = ['Name', 'Phone', 'Email', 'Website', 'Source', 'Service', 'Status', 'Assigned to', 'Created'];
      const csv = [columns.map(csvCell).join(','), ...rows.map((lead) => [
        lead.name, lead.phone, lead.email, lead.websiteName, lead.source, lead.service,
        lead.status, lead.assignedName, lead.createdAt,
      ].map(csvCell).join(','))].join('\r\n');
      return new Response(`\uFEFF${csv}\r\n`, {
        headers: {
          ...securityHeaders,
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="webxni-${businessId}-leads.csv"`,
        },
      });
    }

    const row = await env.WEBXNI_DB.prepare(
      `${leadSelect} WHERE l.id = ? AND l.business_id = ?`,
    ).bind(leadId, businessId).first<LeadRow>();
    if (!row) return json({ error: 'Lead not found' }, 404);

    if (leadNotePath) {
      if (!hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner', 'editor'])) {
        return json({ error: 'Lead update access denied' }, 403);
      }
      const body = (await request.json().catch(() => null)) as { body?: string } | null;
      const noteBody = body?.body?.trim();
      if (!noteBody || noteBody.length < 2 || noteBody.length > 4000) {
        return json({ error: 'Note must be between 2 and 4000 characters' }, 400);
      }
      const noteId = crypto.randomUUID();
      await env.WEBXNI_DB.batch([
        env.WEBXNI_DB.prepare(
          'INSERT INTO lead_notes (id, lead_id, author_id, body) VALUES (?, ?, ?, ?)',
        ).bind(noteId, leadId, session.userId, noteBody),
        env.WEBXNI_DB.prepare(
          'UPDATE leads SET updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        ).bind(leadId),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id)
           VALUES (?, 'webxni', ?, ?, 'user', 'lead.note.create', 'lead', ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, leadId),
      ]);
      return json({ note: { id: noteId, body: noteBody, authorId: session.userId, authorName: session.displayName, createdAt: new Date().toISOString() } }, 201);
    }

    if (request.method === 'GET') {
      const noteResult = await env.WEBXNI_DB.prepare(
        `SELECT n.id, n.body, n.author_id, u.display_name AS author_name, n.created_at
         FROM lead_notes n JOIN users u ON u.id = n.author_id
         WHERE n.lead_id = ? ORDER BY n.created_at DESC`,
      ).bind(leadId).all<{ id: string; body: string; author_id: string; author_name: string; created_at: string }>();
      return json({
        lead: mapLead(row),
        notes: noteResult.results.map((note) => ({
          id: note.id, body: note.body, authorId: note.author_id,
          authorName: note.author_name, createdAt: note.created_at,
        })),
      });
    }

    const body = (await request.json().catch(() => null)) as { status?: string; assignedTo?: string | null } | null;
    if (!hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner', 'editor'])) {
      return json({ error: 'Lead update access denied' }, 403);
    }
    if (!body?.status || !leadStatuses.has(body.status)) return json({ error: 'Choose a valid lead status' }, 400);
    if (body.assignedTo !== null && typeof body.assignedTo !== 'string') return json({ error: 'Choose a valid assignee' }, 400);
    let assignedName: string | null = null;
    if (body.assignedTo) {
      const assignee = await env.WEBXNI_DB.prepare(
        `SELECT DISTINCT u.id, u.display_name FROM users u JOIN memberships m ON m.user_id = u.id
         WHERE u.id = ? AND u.status = 'active' AND (m.business_id = ? OR m.role = 'webxni_admin')`,
      ).bind(body.assignedTo, businessId).first<{ id: string; display_name: string }>();
      if (!assignee) return json({ error: 'Assignee does not have access to this business' }, 400);
      assignedName = assignee.display_name;
    }
    await env.WEBXNI_DB.batch([
      env.WEBXNI_DB.prepare(
        'UPDATE leads SET status = ?, assigned_to = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      ).bind(body.status, body.assignedTo, leadId),
      env.WEBXNI_DB.prepare(
        `INSERT INTO audit_events
         (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
         VALUES (?, 'webxni', ?, ?, 'user', 'lead.update', 'lead', ?, ?)`,
      ).bind(crypto.randomUUID(), businessId, session.userId, leadId, JSON.stringify({ status: body.status, assignedTo: body.assignedTo })),
    ]);
    return json({ lead: mapLead({ ...row, status: body.status as LeadRow['status'], assigned_to: body.assignedTo, assigned_name: assignedName, updated_at: new Date().toISOString() }) });
  }

  if (reportingPath || reportingTestStatePath) {
    const businessId = (reportingPath ?? reportingTestStatePath)![1];
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (!businessCatalog(env).some((business) => business.id === businessId)) return json({ error: 'Business not found' }, 404);
    if (!env.WEBXNI_DB) return json({ error: 'Reporting storage unavailable' }, 503);

    if (reportingPath) {
      const data = await getReportingData(env, businessId, session, url.searchParams.get('websiteId'), url.searchParams.get('period'));
      return json(data);
    }

    if (env.APP_ENV !== 'test') return json({ error: 'Reporting fixtures are available only in an isolated test preview' }, 403);
    if (!hasBusinessRole(session, businessId, ['webxni_admin'])) return json({ error: 'Fixture management requires WebXNI administrator access' }, 403);
    const body = (await request.json().catch(() => null)) as {
      provider?: ReportingProvider; websiteId?: string; period?: ReportingPeriod; state?: ReportingState;
    } | null;
    const validProviders: ReportingProvider[] = ['search_console', 'ga4'];
    const validPeriods: ReportingPeriod[] = ['7d', '28d', '90d'];
    const validStates: ReportingState[] = ['connected', 'disconnected', 'empty', 'stale', 'revoked', 'error', 'unavailable'];
    if (!body?.provider || !validProviders.includes(body.provider) || !body.websiteId || !body.period || !validPeriods.includes(body.period) || !body.state || !validStates.includes(body.state)) {
      return json({ error: 'Choose a valid provider, website, period and fixture state' }, 400);
    }
    const website = await env.WEBXNI_DB.prepare(
      'SELECT id, name, canonical_domain FROM websites WHERE id = ? AND business_id = ?',
    ).bind(body.websiteId, businessId).first<{ id: string; name: string; canonical_domain: string }>();
    if (!website) return json({ error: 'Website not found for this business' }, 404);

    let connection = await env.WEBXNI_DB.prepare(
      'SELECT id FROM reporting_connections WHERE business_id = ? AND provider = ?',
    ).bind(businessId, body.provider).first<{ id: string }>();
    if (!connection) {
      connection = { id: crypto.randomUUID() };
      await env.WEBXNI_DB.prepare(
        `INSERT INTO reporting_connections (id, business_id, provider, status)
         VALUES (?, ?, ?, 'disconnected')`,
      ).bind(connection.id, businessId, body.provider).run();
    }
    let property = await env.WEBXNI_DB.prepare(
      'SELECT id FROM reporting_properties WHERE connection_id = ? AND website_id = ?',
    ).bind(connection.id, website.id).first<{ id: string }>();

    const providerStatus = body.state === 'error' ? 'error'
      : body.state === 'revoked' ? 'revoked'
        : body.state === 'disconnected' ? 'disconnected' : 'connected';
    await env.WEBXNI_DB.prepare(
      `UPDATE reporting_connections SET status = ?, last_synced_at = ?, error_message = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).bind(
      providerStatus,
      ['connected', 'empty', 'unavailable'].includes(body.state) ? new Date().toISOString() : body.state === 'stale' ? '2026-10-01T00:00:00.000Z' : null,
      body.state === 'error' ? 'Fixture provider failure: reporting API temporarily unavailable.' : null,
      connection.id,
    ).run();

    if (body.state === 'unavailable') {
      if (property) await env.WEBXNI_DB.prepare('UPDATE reporting_properties SET active = 0 WHERE id = ?').bind(property.id).run();
    } else if (['connected', 'empty', 'stale'].includes(body.state)) {
      if (!property) {
        property = { id: crypto.randomUUID() };
        await env.WEBXNI_DB.prepare(
          `INSERT INTO reporting_properties
           (id, connection_id, website_id, external_property_key, display_name)
           VALUES (?, ?, ?, ?, ?)`,
        ).bind(
          property.id, connection.id, website.id,
          body.provider === 'search_console' ? `sc-domain:${website.canonical_domain}` : `properties/FIXTURE-${website.id}`,
          `${website.name} · ${reportingDefinitions[body.provider].label}`,
        ).run();
      } else {
        await env.WEBXNI_DB.prepare('UPDATE reporting_properties SET active = 1 WHERE id = ?').bind(property.id).run();
      }
      await env.WEBXNI_DB.prepare(
        'DELETE FROM reporting_snapshots WHERE property_id = ? AND period = ?',
      ).bind(property.id, body.period).run();
      if (body.state !== 'empty') {
        const days = body.period === '7d' ? 7 : body.period === '90d' ? 90 : 28;
        const periodEnd = new Date();
        const periodStart = new Date(periodEnd.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
        await env.WEBXNI_DB.prepare(
          `INSERT INTO reporting_snapshots
           (id, property_id, period, period_start, period_end, metrics_json, recorded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          crypto.randomUUID(), property.id, body.period,
          periodStart.toISOString().slice(0, 10), periodEnd.toISOString().slice(0, 10),
          JSON.stringify(fixtureReportingValues(body.provider, body.period)),
          body.state === 'stale' ? '2026-10-01T00:00:00.000Z' : new Date().toISOString(),
        ).run();
      }
    }
    await env.WEBXNI_DB.prepare(
      `INSERT INTO audit_events
       (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
       VALUES (?, 'webxni', ?, ?, 'user', 'reporting.fixture.state', 'reporting_connection', ?, ?)`,
    ).bind(crypto.randomUUID(), businessId, session.userId, connection.id, JSON.stringify({ provider: body.provider, state: body.state, websiteId: body.websiteId, period: body.period })).run();
    return json(await getReportingData(env, businessId, session, body.websiteId, body.period));
  }

  if (settingsPath || settingsMemberCollectionPath || settingsMemberPath || settingsMemberRevokePath || settingsConnectionPath) {
    const route = settingsPath ?? settingsMemberCollectionPath ?? settingsMemberPath ?? settingsMemberRevokePath ?? settingsConnectionPath;
    const businessId = route![1];
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (!businessCatalog(env).some((business) => business.id === businessId)) return json({ error: 'Business not found' }, 404);
    if (!env.WEBXNI_DB) return json({ error: 'Settings storage unavailable' }, 503);
    const permissions = settingsPermissions(session, businessId);

    if (settingsPath) return json(await getSettingsData(env, businessId, session));

    if (settingsMemberCollectionPath) {
      if (!permissions.manageTeam) return json({ error: 'Team management access denied' }, 403);
      const body = (await request.json().catch(() => null)) as { name?: string; email?: string; role?: string } | null;
      const name = body?.name?.trim();
      const email = body?.email?.trim().toLowerCase();
      const role = body?.role;
      if (!name || name.length < 2 || name.length > 100) return json({ error: 'Name must be between 2 and 100 characters' }, 400);
      if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Enter a valid email address' }, 400);
      if (role !== 'business_owner' && role !== 'editor') return json({ error: 'Choose owner or editor' }, 400);
      if (role === 'business_owner' && !permissions.manageOwners) return json({ error: 'Only a WebXNI administrator can assign owners' }, 403);

      const existingUser = await env.WEBXNI_DB.prepare(
        `SELECT u.id, u.display_name,
          EXISTS(SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.role = 'webxni_admin') AS is_global_admin
         FROM users u WHERE lower(u.email) = ?`,
      ).bind(email).first<{ id: string; display_name: string; is_global_admin: number }>();
      if (existingUser?.is_global_admin) return json({ error: 'This account is managed globally by WebXNI' }, 409);
      const userId = existingUser?.id ?? crypto.randomUUID();
      const existingMembership = await env.WEBXNI_DB.prepare(
        'SELECT id FROM memberships WHERE user_id = ? AND business_id = ?',
      ).bind(userId, businessId).first<{ id: string }>();
      if (existingMembership) return json({ error: 'This user already has access to the business' }, 409);

      const membershipId = crypto.randomUUID();
      const statements: D1PreparedStatement[] = [];
      if (!existingUser) {
        statements.push(env.WEBXNI_DB.prepare(
          "INSERT INTO users (id, email, display_name, status) VALUES (?, ?, ?, 'active')",
        ).bind(userId, email, name));
      }
      statements.push(
        env.WEBXNI_DB.prepare(
          `INSERT INTO memberships (id, user_id, business_id, organization_id, role)
           VALUES (?, ?, ?, 'webxni', ?)`,
        ).bind(membershipId, userId, businessId, role),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, ?, 'user', 'settings.member.invite', 'membership', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, membershipId, JSON.stringify({ role })),
      );
      await env.WEBXNI_DB.batch(statements);
      return json({ member: {
        membershipId, userId, name: existingUser?.display_name ?? name, email, role,
        scope: 'business', createdAt: new Date().toISOString(),
      } }, 201);
    }

    if (settingsMemberPath || settingsMemberRevokePath) {
      if (!permissions.manageTeam) return json({ error: 'Team management access denied' }, 403);
      const membershipId = (settingsMemberPath ?? settingsMemberRevokePath)![2];
      const target = await env.WEBXNI_DB.prepare(
        `SELECT m.id AS membership_id, m.user_id, m.role, m.created_at, u.display_name, u.email
         FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.id = ? AND m.business_id = ?`,
      ).bind(membershipId, businessId).first<{
        membership_id: string; user_id: string; role: MembershipRow['role']; created_at: string;
        display_name: string; email: string;
      }>();
      if (!target) return json({ error: 'Business membership not found' }, 404);
      if (target.user_id === session.userId) return json({ error: 'You cannot change or revoke your own active membership' }, 400);

      if (settingsMemberRevokePath) {
        if (target.role !== 'editor' && !permissions.manageOwners) {
          return json({ error: 'Only a WebXNI administrator can revoke an owner' }, 403);
        }
        await env.WEBXNI_DB.batch([
          env.WEBXNI_DB.prepare('DELETE FROM memberships WHERE id = ?').bind(membershipId),
          env.WEBXNI_DB.prepare(
            `INSERT INTO audit_events
             (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
             VALUES (?, 'webxni', ?, ?, 'user', 'settings.member.revoke', 'membership', ?, ?)`,
          ).bind(crypto.randomUUID(), businessId, session.userId, membershipId, JSON.stringify({ previousRole: target.role })),
        ]);
        return json({ revoked: true });
      }

      if (!permissions.manageOwners) return json({ error: 'Only a WebXNI administrator can change roles' }, 403);
      const body = (await request.json().catch(() => null)) as { role?: string } | null;
      if (body?.role !== 'business_owner' && body?.role !== 'editor') return json({ error: 'Choose owner or editor' }, 400);
      await env.WEBXNI_DB.batch([
        env.WEBXNI_DB.prepare('UPDATE memberships SET role = ? WHERE id = ?').bind(body.role, membershipId),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, ?, 'user', 'settings.member.role.update', 'membership', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, membershipId, JSON.stringify({ previousRole: target.role, role: body.role })),
      ]);
      return json({ member: {
        membershipId, userId: target.user_id, name: target.display_name, email: target.email,
        role: body.role, scope: 'business', createdAt: target.created_at,
      } });
    }

    if (settingsConnectionPath) {
      if (!permissions.manageConnections) return json({ error: 'Connection management access denied' }, 403);
      const action = settingsConnectionPath[3];
      const existing = await env.WEBXNI_DB.prepare(
        `SELECT id FROM integrations WHERE business_id = ? AND website_id IS NULL AND provider = 'mock_oauth'
         ORDER BY updated_at DESC LIMIT 1`,
      ).bind(businessId).first<{ id: string }>();
      if (action === 'connect') {
        if (env.APP_ENV !== 'test') return json({ error: 'The OAuth simulator is available only in an isolated test preview' }, 403);
        const body = (await request.json().catch(() => null)) as { accountLabel?: string } | null;
        const accountLabel = body?.accountLabel?.trim();
        if (!accountLabel || accountLabel.length < 3 || accountLabel.length > 80) {
          return json({ error: 'Test account label must be between 3 and 80 characters' }, 400);
        }
        const integrationId = existing?.id ?? crypto.randomUUID();
        const connectionStatement = existing
          ? env.WEBXNI_DB.prepare(
            `UPDATE integrations SET status = 'connected', public_config_json = ?, secret_reference = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          ).bind(JSON.stringify({ accountLabel }), `mock-vault/${crypto.randomUUID()}`, integrationId)
          : env.WEBXNI_DB.prepare(
            `INSERT INTO integrations
             (id, business_id, website_id, provider, status, public_config_json, secret_reference)
             VALUES (?, ?, NULL, 'mock_oauth', 'connected', ?, ?)`,
          ).bind(integrationId, businessId, JSON.stringify({ accountLabel }), `mock-vault/${crypto.randomUUID()}`);
        await env.WEBXNI_DB.batch([
          connectionStatement,
          env.WEBXNI_DB.prepare(
            `INSERT INTO audit_events
             (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id)
             VALUES (?, 'webxni', ?, ?, 'user', 'settings.connection.connect', 'integration', ?)`,
          ).bind(crypto.randomUUID(), businessId, session.userId, integrationId),
        ]);
      } else {
        if (existing) {
          await env.WEBXNI_DB.batch([
            env.WEBXNI_DB.prepare(
              `UPDATE integrations SET status = 'disconnected', public_config_json = '{}', secret_reference = NULL,
               updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            ).bind(existing.id),
            env.WEBXNI_DB.prepare(
              `INSERT INTO audit_events
               (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id)
               VALUES (?, 'webxni', ?, ?, 'user', 'settings.connection.revoke', 'integration', ?)`,
            ).bind(crypto.randomUUID(), businessId, session.userId, existing.id),
          ]);
        }
      }
      return json(await getSettingsData(env, businessId, session));
    }
  }

  if (agentTaskCollectionPath || agentTaskActionPath) {
    const businessId = (agentTaskCollectionPath ?? agentTaskActionPath!)[1];
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    if (env.APP_ENV !== 'test') {
      return json({ error: 'The fixture agent is available only in an isolated test preview' }, 403);
    }
    if (!env.WEBXNI_DB) return json({ error: 'Agent fixture storage unavailable' }, 503);
    if (!businessCatalog(env).some((business) => business.id === businessId)) {
      return json({ error: 'Business not found' }, 404);
    }

    if (agentTaskCollectionPath) {
      const selectedWebsiteId = url.searchParams.get('websiteId');
      if (request.method === 'GET') {
        return json(await getAgentFixtureData(env, businessId, selectedWebsiteId, session));
      }
      if (!hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner', 'editor'])) {
        return json({ error: 'Agent request permission denied' }, 403);
      }
      const body = (await request.json().catch(() => null)) as {
        websiteId?: string;
        requestedTool?: string;
        requestText?: string;
        sourceContent?: string;
        pagePath?: string;
      } | null;
      const websiteId = body?.websiteId?.trim();
      const requestedTool = body?.requestedTool?.trim() ?? '';
      const requestText = body?.requestText?.trim() ?? '';
      const sourceContent = body?.sourceContent?.trim() ?? '';
      const pagePath = body?.pagePath?.trim() ?? '';
      if (!websiteId) return json({ error: 'Choose a website for this agent task' }, 400);
      if (!requestedTool || requestedTool.length > 80) return json({ error: 'Choose a valid agent tool' }, 400);
      if (requestText.length < 5 || requestText.length > 1000) return json({ error: 'Task request must be between 5 and 1000 characters' }, 400);
      if (sourceContent.length > 5000) return json({ error: 'Source content must be 5000 characters or fewer' }, 400);
      if (!pagePath.startsWith('/') || pagePath.length > 200) return json({ error: 'Page path must start with / and be 200 characters or fewer' }, 400);
      const website = await env.WEBXNI_DB.prepare(
        `SELECT id, name, repository_full_name FROM websites WHERE id = ? AND business_id = ?`,
      ).bind(websiteId, businessId).first<{ id: string; name: string; repository_full_name: string }>();
      if (!website) return json({ error: 'Website not found for this business' }, 404);
      const taskId = crypto.randomUUID();
      const requestDigest = await sha256Text(JSON.stringify({ businessId, websiteId, requestedTool, requestText, sourceContent, pagePath }));
      const toolAllowed = Object.prototype.hasOwnProperty.call(agentFixtureTools, requestedTool);
      const requestAudit = env.WEBXNI_DB.prepare(
        `INSERT INTO audit_events
         (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
         VALUES (?, 'webxni', ?, ?, 'user', 'agent_fixture.request', 'agent_task', ?, ?)`,
      ).bind(crypto.randomUUID(), businessId, session.userId, taskId, JSON.stringify({ websiteId, requestedTool, requestDigest }));

      if (!toolAllowed) {
        await env.WEBXNI_DB.batch([
          env.WEBXNI_DB.prepare(
            `INSERT INTO agent_fixture_tasks
             (id, business_id, website_id, created_by, requested_tool, status, request_text, source_content, page_path, request_digest)
             VALUES (?, ?, ?, ?, ?, 'denied', ?, ?, ?, ?)`,
          ).bind(taskId, businessId, websiteId, session.userId, requestedTool, requestText, sourceContent, pagePath, requestDigest),
          requestAudit,
          env.WEBXNI_DB.prepare(
            `INSERT INTO audit_events
             (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
             VALUES (?, 'webxni', ?, 'fixture-agent', 'system', 'agent_fixture.tool_denied', 'agent_task', ?, ?)`,
          ).bind(crypto.randomUUID(), businessId, taskId, JSON.stringify({ websiteId, requestedTool, reason: 'not_allowlisted' })),
        ]);
        return json({ error: 'Requested tool is not in the server allowlist', taskId }, 403);
      }

      const normalizedRequest = requestText.replace(/\s+/g, ' ').trim();
      const proposal = {
        kind: 'page-draft-proposal' as const,
        websiteId,
        repository: website.repository_full_name,
        pagePath,
        fields: {
          pageTitle: `${website.name} — proposed update`.slice(0, 160),
          metaDescription: `Fixture-only draft proposal for ${website.name}: ${normalizedRequest}`.slice(0, 320),
          headline: `Proposed: ${normalizedRequest}`.slice(0, 200),
        },
        sourceExcerpt: sourceContent.slice(0, 240),
        boundary: 'Human review only. Approval cannot execute or publish this proposal.',
      };
      const proposalJson = JSON.stringify(proposal);
      const proposalDigest = await sha256Text(`${taskId}\n${requestDigest}\n${proposalJson}`);
      await env.WEBXNI_DB.batch([
        env.WEBXNI_DB.prepare(
          `INSERT INTO agent_fixture_tasks
           (id, business_id, website_id, created_by, requested_tool, status, request_text, source_content,
            page_path, request_digest, proposal_json, proposal_digest)
           VALUES (?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?, ?)`,
        ).bind(taskId, businessId, websiteId, session.userId, requestedTool, requestText, sourceContent, pagePath, requestDigest, proposalJson, proposalDigest),
        requestAudit,
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, 'fixture-agent', 'system', 'agent_fixture.tool_allowed', 'agent_task', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, taskId, JSON.stringify({ websiteId, requestedTool })),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, 'fixture-agent', 'agent', 'agent_fixture.proposal', 'agent_task', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, taskId, JSON.stringify({ websiteId, requestedTool, proposalDigest })),
      ]);
      return json(await getAgentFixtureData(env, businessId, websiteId, session), 201);
    }

    const taskId = agentTaskActionPath![2];
    const action = agentTaskActionPath![3] as 'approve' | 'deny' | 'revoke' | 'fixture-apply';
    const task = await env.WEBXNI_DB.prepare(
      `SELECT t.id, t.website_id, t.status, t.proposal_digest
       FROM agent_fixture_tasks t JOIN websites w ON w.id = t.website_id
       WHERE t.id = ? AND t.business_id = ? AND w.business_id = ?`,
    ).bind(taskId, businessId, businessId).first<{
      id: string; website_id: string; status: 'proposed' | 'approved' | 'denied' | 'revoked'; proposal_digest: string | null;
    }>();
    if (!task) return json({ error: 'Agent task not found for this business' }, 404);

    if (action === 'fixture-apply') {
      const deniedAction = task.status === 'approved'
        ? 'agent_fixture.execution_denied_boundary'
        : 'agent_fixture.execution_denied_unapproved';
      await env.WEBXNI_DB.prepare(
        `INSERT INTO audit_events
         (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
         VALUES (?, 'webxni', ?, ?, 'user', ?, 'agent_task', ?, ?)`,
      ).bind(crypto.randomUUID(), businessId, session.userId, deniedAction, task.id, JSON.stringify({ websiteId: task.website_id, status: task.status })).run();
      return json({
        error: task.status === 'approved'
          ? 'Agent execution is outside this milestone. Approval records human review only'
          : 'An unapproved proposal cannot be applied',
      }, task.status === 'approved' ? 403 : 409);
    }

    if (!hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner'])) {
      return json({ error: 'Human review permission denied' }, 403);
    }
    const body = (await request.json().catch(() => null)) as { proposalDigest?: string | null } | null;
    if (action === 'approve') {
      if (task.status !== 'proposed') return json({ error: 'Only a current proposed task can be approved' }, 409);
      if (!task.proposal_digest || body?.proposalDigest !== task.proposal_digest) {
        await env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, ?, 'user', 'agent_fixture.approval_denied_stale', 'agent_task', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, task.id, JSON.stringify({ websiteId: task.website_id })).run();
        return json({ error: 'Proposal digest is stale or does not match the exact reviewed change' }, 409);
      }
      await env.WEBXNI_DB.batch([
        env.WEBXNI_DB.prepare(
          `UPDATE agent_fixture_tasks SET status = 'approved', reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        ).bind(session.userId, task.id),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, ?, 'user', 'agent_fixture.approval', 'agent_task', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, task.id, JSON.stringify({ websiteId: task.website_id, proposalDigest: task.proposal_digest })),
      ]);
    } else if (action === 'deny') {
      if (task.status !== 'proposed') return json({ error: 'Only a proposed task can be denied' }, 409);
      await env.WEBXNI_DB.batch([
        env.WEBXNI_DB.prepare(
          `UPDATE agent_fixture_tasks SET status = 'denied', reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        ).bind(session.userId, task.id),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, ?, 'user', 'agent_fixture.denial', 'agent_task', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, task.id, JSON.stringify({ websiteId: task.website_id })),
      ]);
    } else {
      if (!['proposed', 'approved'].includes(task.status)) return json({ error: 'This task cannot be revoked' }, 409);
      await env.WEBXNI_DB.batch([
        env.WEBXNI_DB.prepare(
          `UPDATE agent_fixture_tasks SET status = 'revoked', reviewed_by = ?, revoked_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        ).bind(session.userId, task.id),
        env.WEBXNI_DB.prepare(
          `INSERT INTO audit_events
           (id, organization_id, business_id, actor_id, actor_type, action, target_type, target_id, details_json)
           VALUES (?, 'webxni', ?, ?, 'user', 'agent_fixture.revocation', 'agent_task', ?, ?)`,
        ).bind(crypto.randomUUID(), businessId, session.userId, task.id, JSON.stringify({ websiteId: task.website_id })),
      ]);
    }
    return json(await getAgentFixtureData(env, businessId, task.website_id, session));
  }

  const match = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/(workspace|websites|leads|blog)$/);
  if (match) {
    const [, businessId, resource] = match;
    if (!canAccessBusiness(session, businessId)) return json({ error: 'Business access denied' }, 403);
    const business = businessCatalog(env).find((item) => item.id === businessId);
    if (!business) return json({ error: 'Business not found' }, 404);

    const scopedWebsites = await getBusinessWebsites(env, businessId);
    const scopedLeads = await getLeads(env, businessId);
    const scopedBlog = await getBlogPosts(env, businessId);

    if (resource === 'websites') return json({ websites: scopedWebsites });
    if (resource === 'leads') return json({ leads: scopedLeads });
    if (resource === 'blog') return json({ drafts: scopedBlog });
    const [seoKeywords, seoInsights, leadAssignees] = await Promise.all([
      getSeoKeywords(env, businessId),
      getSeoInsights(env, businessId),
      getLeadAssignees(env, businessId),
    ]);
    return json({
      business, websites: scopedWebsites, leads: scopedLeads, drafts: scopedBlog,
      seoKeywords, seoInsights, leadAssignees,
      permissions: {
        leadUpdate: hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner', 'editor']),
        leadExport: hasBusinessRole(session, businessId, ['webxni_admin', 'business_owner']),
      },
    });
  }

  if (url.pathname === '/api/agent/plan') {
    const body = (await request.json().catch(() => null)) as { businessId?: string; prompt?: string } | null;
    if (!body?.businessId || !businessCatalog(env).some((business) => business.id === body.businessId)) {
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
