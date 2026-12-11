import { blogDrafts, businesses, leads, websites } from './seed';

export interface Env {
  ASSETS?: Fetcher;
  APP_ENV?: string;
  WEBXNI_DB?: D1Database;
  MEDIA?: R2Bucket;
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

  if (url.pathname === '/api/businesses') return json({ businesses });

  const match = url.pathname.match(/^\/api\/businesses\/([a-z0-9-]+)\/(workspace|websites|leads|blog)$/);
  if (match) {
    const [, businessId, resource] = match;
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
