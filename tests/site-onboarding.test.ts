import { describe, expect, it, vi } from 'vitest';
import { discoverExistingWebsite, fetchImportableImage, type SiteFetcher } from '../src/worker/site-onboarding';

function response(body: string, options: { status?: number; type?: string; url?: string } = {}) {
  const value = new Response(body, {
    status: options.status ?? 200,
    headers: { 'content-type': options.type ?? 'text/html; charset=utf-8' },
  });
  if (options.url) Object.defineProperty(value, 'url', { value: options.url });
  return value;
}

function mappedFetcher(map: Record<string, Response>): SiteFetcher {
  return vi.fn(async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    const found = map[url];
    return found ? found.clone() : response('not found', { status: 404, type: 'text/plain' });
  });
}

describe('existing website onboarding discovery', () => {
  it('discovers scoped pages, content signals and media from a sitemap', async () => {
    const fetcher = mappedFetcher({
      'https://danielslockkey.com/': response(`<!doctype html><html><head><title>Daniel's Lock & Key</title><meta name="description" content="Mobile locksmith services"></head><body><h1>Mobile Locksmith</h1><img src="/hero.webp" alt="Service van"><a href="/contact/">Contact</a></body></html>`),
      'https://danielslockkey.com/robots.txt': response('User-agent: *\nAllow: /\nSitemap: https://danielslockkey.com/sitemap-index.xml', { type: 'text/plain' }),
      'https://danielslockkey.com/sitemap-index.xml': response('<sitemapindex><sitemap><loc>https://danielslockkey.com/sitemap-0.xml</loc></sitemap></sitemapindex>', { type: 'application/xml' }),
      'https://danielslockkey.com/sitemap-0.xml': response('<urlset><url><loc>https://danielslockkey.com/</loc></url><url><loc>https://danielslockkey.com/car-lockout/</loc></url><url><loc>https://example.com/blocked/</loc></url></urlset>', { type: 'application/xml' }),
      'https://danielslockkey.com/car-lockout/': response('<html><head><title>Car Lockout</title><meta name="description" content="Car entry assistance"></head><body><h1>Car Lockout Help</h1><img src="https://cdn.example.test/photo.jpg" alt="Technician"></body></html>'),
    });
    const result = await discoverExistingWebsite({
      website: { id: 'daniels-main', domain: 'danielslockkey.com' },
      fetcher,
      now: new Date('2026-12-13T07:00:00Z'),
    });
    expect(result.state).toBe('ready');
    expect(result.homepageStatus).toBe(200);
    expect(result.robotsAllowsSampling).toBe(true);
    expect(result.pages.map((page) => page.path)).toEqual(['/', '/car-lockout/']);
    expect(result.pages[1]).toMatchObject({ title: 'Car Lockout', headline: 'Car Lockout Help' });
    expect(result.media).toEqual(expect.arrayContaining([
      expect.objectContaining({ url: 'https://danielslockkey.com/hero.webp', altText: 'Service van', sameHost: true }),
      expect.objectContaining({ url: 'https://cdn.example.test/photo.jpg', altText: 'Technician', sameHost: false }),
    ]));
    expect(result.contentSignals).toEqual(expect.arrayContaining(["Daniel's Lock & Key", 'Mobile Locksmith', 'Car Lockout']));
    expect(JSON.stringify(result)).not.toMatch(/position|impressions|clicks|ranking/i);
  });

  it('respects a full robots sampling block and still reports discovered URLs without fetching them', async () => {
    const fetcher = mappedFetcher({
      'https://blocked.example.com/': response('<html><head><title>Blocked Example</title></head><body><h1>Home</h1></body></html>'),
      'https://blocked.example.com/robots.txt': response('User-agent: *\nDisallow: /\nSitemap: https://blocked.example.com/sitemap.xml', { type: 'text/plain' }),
      'https://blocked.example.com/sitemap.xml': response('<urlset><url><loc>https://blocked.example.com/</loc></url><url><loc>https://blocked.example.com/private/</loc></url></urlset>', { type: 'application/xml' }),
    });
    const result = await discoverExistingWebsite({
      website: { id: 'blocked-main', domain: 'blocked.example.com' }, fetcher,
    });
    expect(result.robotsAllowsSampling).toBe(false);
    expect(result.pages.map((page) => page.path)).toEqual(['/', '/private/']);
    expect(result.pages[1].title).toBeNull();
    expect(fetcher).not.toHaveBeenCalledWith('https://blocked.example.com/private/', expect.anything());
  });

  it('blocks cross-domain redirects and unsafe registered domains', async () => {
    const redirecting: SiteFetcher = vi.fn(async () => response('<html/>', { url: 'https://attacker.example/' }));
    const redirected = await discoverExistingWebsite({
      website: { id: 'daniels-main', domain: 'danielslockkey.com' }, fetcher: redirecting,
    });
    expect(redirected.state).toBe('unavailable');
    expect(redirected.errors.join(' ')).toMatch(/Cross-domain redirect blocked/);

    await expect(discoverExistingWebsite({
      website: { id: 'unsafe', domain: '127.0.0.1' }, fetcher: redirecting,
    })).rejects.toThrow(/not safe/);
  });
});

describe('reviewed onboarding media import', () => {
  it('accepts a bounded same-domain HTTPS image', async () => {
    const fetcher: SiteFetcher = vi.fn(async () => response('image-bytes', {
      type: 'image/webp', url: 'https://danielslockkey.com/media/van.webp',
    }));
    const result = await fetchImportableImage({
      website: { domain: 'danielslockkey.com' },
      sourceUrl: 'https://danielslockkey.com/media/van.webp',
      fetcher,
    });
    expect(result).toMatchObject({ mimeType: 'image/webp', filename: 'van.webp', bytes: 11 });
    expect(new TextDecoder().decode(result.body)).toBe('image-bytes');
  });

  it('rejects external sources, cross-domain redirects and non-images', async () => {
    const fetcher: SiteFetcher = vi.fn(async () => response('not-image', { type: 'text/html' }));
    await expect(fetchImportableImage({
      website: { domain: 'danielslockkey.com' }, sourceUrl: 'https://cdn.example.com/image.jpg', fetcher,
    })).rejects.toThrow(/registered website domain/);

    const redirecting: SiteFetcher = vi.fn(async () => response('image', {
      type: 'image/jpeg', url: 'https://attacker.example/image.jpg',
    }));
    await expect(fetchImportableImage({
      website: { domain: 'danielslockkey.com' }, sourceUrl: 'https://danielslockkey.com/image.jpg', fetcher: redirecting,
    })).rejects.toThrow(/Cross-domain image redirect blocked/);

    await expect(fetchImportableImage({
      website: { domain: 'danielslockkey.com' }, sourceUrl: 'https://danielslockkey.com/image.jpg', fetcher,
    })).rejects.toThrow(/not a supported image/);
  });
});
