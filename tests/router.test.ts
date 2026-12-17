import { describe, expect, it } from 'vitest';
import { handleRequest as route, type Env } from '../src/worker/router';

const handleRequest = (req: Request, env: Env = {}) => route(req, { APP_ENV: 'development', ...env });

describe('WebXNI Studio API', () => {
  it('reports health with hardened API headers', async () => {
    const response = await handleRequest(new Request('http://localhost:3000/api/health'));
    expect(response.status).toBe(200);
    expect(response.headers.get('x-robots-tag')).toBe('noindex,nofollow');
    await expect(response.json()).resolves.toMatchObject({ ok: true, service: 'webxni-studio' });
  });

  it('fails closed in production without Cloudflare Access identity headers', async () => {
    const response = await handleRequest(
      new Request('http://localhost:3000/api/businesses'),
      { APP_ENV: 'production' },
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: 'Authentication required' });
  });

  it('isolates workspace data by business', async () => {
    const response = await handleRequest(new Request('http://localhost:3000/api/businesses/daniels/workspace'));
    const body = await response.json() as { websites: Array<{ businessId: string }> };
    expect(response.status).toBe(200);
    expect(body.websites.length).toBe(1);
    expect(body.websites.every((site) => site.businessId === 'daniels')).toBe(true);
  });

  it('discovers only the registered website through an injected read-only fetcher', async () => {
    const siteFetch = async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /', { status: 200, headers: { 'content-type': 'text/plain' } });
      if (url.endsWith('.xml')) return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } });
      return new Response('<html><head><title>Daniel Fixture</title></head><body><h1>Fixture Home</h1><img src="/fixture.webp" alt="Fixture image"></body></html>', {
        status: 200, headers: { 'content-type': 'text/html' },
      });
    };
    const response = await handleRequest(
      new Request('http://localhost:3000/api/businesses/daniels/websites/daniels-main/onboarding/discovery'),
      { SITE_FETCH: siteFetch },
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      discovery: {
        websiteId: 'daniels-main', domain: 'danielslockkey.com', homepageStatus: 200,
        pages: [{ path: '/', title: 'Daniel Fixture', headline: 'Fixture Home' }],
        media: [{ url: 'https://danielslockkey.com/fixture.webp', sameHost: true }],
      },
    });

    const wrongBusiness = await handleRequest(
      new Request('http://localhost:3000/api/businesses/caliview/websites/daniels-main/onboarding/discovery'),
      { SITE_FETCH: siteFetch },
    );
    expect(wrongBusiness.status).toBe(404);
  });

  it('rejects unknown businesses', async () => {
    const response = await handleRequest(new Request('http://localhost:3000/api/businesses/not-real/leads'));
    expect(response.status).toBe(404);
  });

  it('keeps agent work in proposal mode', async () => {
    const response = await handleRequest(new Request('http://localhost:3000/api/agent/plan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessId: 'daniels', prompt: 'Draft a blog post about residential rekeying.' }),
    }));
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toMatchObject({ status: 'proposal', businessId: 'daniels' });
  });

  it('fails closed for fixture agent tasks outside isolated test mode', async () => {
    const read = await handleRequest(
      new Request('http://localhost:3000/api/businesses/daniels/agent/tasks?websiteId=daniels-main'),
      { APP_ENV: 'development' },
    );
    expect(read.status).toBe(403);
    await expect(read.json()).resolves.toMatchObject({
      error: 'The fixture agent is available only in an isolated test preview',
    });

    const apply = await handleRequest(
      new Request('http://localhost:3000/api/businesses/daniels/agent/tasks/abc/fixture-apply', { method: 'POST' }),
      { APP_ENV: 'development' },
    );
    expect(apply.status).toBe(403);
  });

  it('does not accept SEO writes when persistent storage is unavailable', async () => {
    const response = await handleRequest(new Request('http://localhost:3000/api/businesses/daniels/seo/keywords', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        websiteId: 'daniels-main',
        keyword: 'emergency locksmith',
        location: 'Los Angeles',
        targetUrl: 'https://danielslockkey.com/',
      }),
    }));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: 'SEO storage unavailable' });
  });

  it('does not run the optimizer through a GET request', async () => {
    const response = await handleRequest(
      new Request('http://localhost:3000/api/businesses/daniels/seo/audit'),
    );

    expect(response.status).toBe(405);
  });

  it('does not accept website drafts when revision storage is unavailable', async () => {
    const response = await handleRequest(new Request(
      'http://localhost:3000/api/businesses/daniels/websites/daniels-main/revisions',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          pagePath: '/',
          pageTitle: 'Daniel Lock and Key',
          metaDescription: '',
          headline: '',
          summary: 'Test safe website draft',
        }),
      },
    ));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: 'Revision storage unavailable' });
  });

  it('fails closed for the GitHub fixture adapter outside isolated test mode', async () => {
    const read = await handleRequest(
      new Request('http://localhost:3000/api/businesses/daniels/websites/daniels-main/publication'),
      { APP_ENV: 'development' },
    );
    expect(read.status).toBe(403);
    await expect(read.json()).resolves.toMatchObject({
      error: 'The GitHub fixture adapter is available only in an isolated test preview',
    });

    const publish = await handleRequest(
      new Request('http://localhost:3000/api/businesses/daniels/websites/daniels-main/revisions/abc/fixture-publish', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ simulateFailure: false }),
      }),
      { APP_ENV: 'development' },
    );
    expect(publish.status).toBe(403);
  });

  it('fails safely when media storage is unavailable', async () => {
    const response = await handleRequest(
      new Request('http://localhost:3000/api/businesses/daniels/media'),
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: 'Media storage unavailable' });
  });

  it('does not accept blog drafts when persistent storage is unavailable', async () => {
    const response = await handleRequest(new Request(
      'http://localhost:3000/api/businesses/daniels/blog/posts',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          websiteId: 'daniels-main',
          title: 'Safe locksmith research draft',
          slug: 'safe-locksmith-research-draft',
          stage: 'research',
          brief: { audience: 'Homeowners', intent: 'Informational', primaryKeyword: 'locksmith research', outline: [] },
          research: { notes: '', sources: [] },
          content: { body: '', metaTitle: '', metaDescription: '' },
        }),
      },
    ));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: 'Blog storage unavailable' });
  });

  it('does not allow unsupported blog publication methods', async () => {
    const response = await handleRequest(new Request(
      'http://localhost:3000/api/businesses/daniels/blog/posts/example',
      { method: 'DELETE' },
    ));
    expect(response.status).toBe(405);
  });

  it('fails closed for lead detail and mutations without persistent storage', async () => {
    const detail = await handleRequest(new Request(
      'http://localhost:3000/api/businesses/daniels/leads/lead-test',
    ));
    expect(detail.status).toBe(503);
    await expect(detail.json()).resolves.toMatchObject({ error: 'Lead storage unavailable' });

    const update = await handleRequest(new Request(
      'http://localhost:3000/api/businesses/daniels/leads/lead-test',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'contacted', assignedTo: null }),
      },
    ));
    expect(update.status).toBe(503);

    const note = await handleRequest(new Request(
      'http://localhost:3000/api/businesses/daniels/leads/lead-test/notes',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body: 'Fictitious note' }),
      },
    ));
    expect(note.status).toBe(503);
  });

  it('does not export leads without persistent storage', async () => {
    const response = await handleRequest(new Request(
      'http://localhost:3000/api/businesses/daniels/leads/export.csv',
    ));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: 'Lead storage unavailable' });
  });

  it('fails closed for Settings without persistent storage', async () => {
    const read = await handleRequest(new Request(
      'http://localhost:3000/api/businesses/daniels/settings',
    ));
    expect(read.status).toBe(503);
    await expect(read.json()).resolves.toMatchObject({ error: 'Settings storage unavailable' });

    const connect = await handleRequest(new Request(
      'http://localhost:3000/api/businesses/daniels/settings/connections/mock_oauth/connect',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ accountLabel: 'Fictitious account' }),
      },
    ));
    expect(connect.status).toBe(503);
  });

  it('requires test authentication storage before impersonating a scoped user', async () => {
    const response = await handleRequest(
      new Request('http://localhost:3000/api/businesses', {
        headers: { 'x-webxni-test-user-id': 'fictitious-user' },
      }),
      { APP_ENV: 'test' },
    );
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: 'Authentication storage unavailable' });
  });

  it('fails closed for provider reporting without persistent storage', async () => {
    const read = await handleRequest(new Request(
      'http://localhost:3000/api/businesses/daniels/reporting?websiteId=daniels-main&period=28d',
    ));
    expect(read.status).toBe(503);
    await expect(read.json()).resolves.toMatchObject({ error: 'Reporting storage unavailable' });

    const fixtureMutation = await handleRequest(new Request(
      'http://localhost:3000/api/businesses/daniels/reporting/test-state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: 'ga4', websiteId: 'daniels-main', period: '28d', state: 'connected' }),
      },
    ));
    expect(fixtureMutation.status).toBe(503);
  });
});
