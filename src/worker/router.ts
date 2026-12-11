import { blogDrafts, businesses, leads, websites } from './seed';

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
  userId: 'local-webxni-admin',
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

export async function handleRequest(request: Request, env: Env = {}): Promise<Response> {
  const url = new URL(request.url);

  if (!url.pathname.startsWith('/api/')) {
    if (!env.ASSETS) return new Response('WebXNI Studio', { headers: { 'content-type': 'text/plain' } });
    return env.ASSETS.fetch(request);
  }

  if (request.method !== 'GET' && !(request.method === 'POST' && url.pathname === '/api/agent/plan')) {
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

  if (url.pathname === '/api/businesses') return json({ businesses });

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
    return json({ business, websites: scopedWebsites, leads: scopedLeads, drafts: scopedBlog });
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
