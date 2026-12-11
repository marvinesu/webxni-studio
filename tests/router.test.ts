import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/worker/router';

describe('WebXNI Studio API', () => {
  it('reports health with hardened API headers', async () => {
    const response = await handleRequest(new Request('https://studio.webxni.com/api/health'));
    expect(response.status).toBe(200);
    expect(response.headers.get('x-robots-tag')).toBe('noindex,nofollow');
    await expect(response.json()).resolves.toMatchObject({ ok: true, service: 'webxni-studio' });
  });

  it('fails closed in production without Cloudflare Access identity headers', async () => {
    const response = await handleRequest(
      new Request('https://studio.webxni.com/api/businesses'),
      { APP_ENV: 'production' },
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: 'Authentication required' });
  });

  it('isolates workspace data by business', async () => {
    const response = await handleRequest(new Request('https://studio.webxni.com/api/businesses/daniels/workspace'));
    const body = await response.json() as { websites: Array<{ businessId: string }> };
    expect(response.status).toBe(200);
    expect(body.websites.length).toBe(1);
    expect(body.websites.every((site) => site.businessId === 'daniels')).toBe(true);
  });

  it('rejects unknown businesses', async () => {
    const response = await handleRequest(new Request('https://studio.webxni.com/api/businesses/not-real/leads'));
    expect(response.status).toBe(404);
  });

  it('keeps agent work in proposal mode', async () => {
    const response = await handleRequest(new Request('https://studio.webxni.com/api/agent/plan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessId: 'daniels', prompt: 'Draft a blog post about residential rekeying.' }),
    }));
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toMatchObject({ status: 'proposal', businessId: 'daniels' });
  });

  it('does not accept SEO writes when persistent storage is unavailable', async () => {
    const response = await handleRequest(new Request('https://studio.webxni.com/api/businesses/daniels/seo/keywords', {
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
      new Request('https://studio.webxni.com/api/businesses/daniels/seo/audit'),
    );

    expect(response.status).toBe(405);
  });

  it('does not accept website drafts when revision storage is unavailable', async () => {
    const response = await handleRequest(new Request(
      'https://studio.webxni.com/api/businesses/daniels/websites/daniels-main/revisions',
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

  it('fails safely when media storage is unavailable', async () => {
    const response = await handleRequest(
      new Request('https://studio.webxni.com/api/businesses/daniels/media'),
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: 'Media storage unavailable' });
  });

  it('does not accept blog drafts when persistent storage is unavailable', async () => {
    const response = await handleRequest(new Request(
      'https://studio.webxni.com/api/businesses/daniels/blog/posts',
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
      'https://studio.webxni.com/api/businesses/daniels/blog/posts/example',
      { method: 'DELETE' },
    ));
    expect(response.status).toBe(405);
  });
});
