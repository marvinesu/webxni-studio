import type { DiscoveredMedia, DiscoveredPage, SiteOnboardingDiscovery, Website } from '../shared/types';

export type SiteFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const maxTextBytes = 1_000_000;
const maxPages = 100;
const maxSamplePages = 5;
const maxMedia = 50;
const maxImportBytes = 20 * 1024 * 1024;

function normalizedHost(hostname: string) {
  return hostname.toLowerCase().replace(/^www\./, '');
}

function isSafeRegisteredDomain(domain: string) {
  const value = domain.trim().toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(value) || !value.includes('.') || value.length > 253) return false;
  if (/^(?:localhost|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(value)) return false;
  return !value.endsWith('.local') && !value.endsWith('.internal') && !value.endsWith('.test')
    && !value.endsWith('.example') && !value.endsWith('.invalid');
}

export async function fetchImportableImage(input: {
  website: Pick<Website, 'domain'>;
  sourceUrl: string;
  fetcher: SiteFetcher;
}) {
  if (!isSafeRegisteredDomain(input.website.domain)) throw new Error('Registered website domain is not safe for import');
  const canonicalHost = normalizedHost(input.website.domain);
  let source: URL;
  try { source = new URL(input.sourceUrl); } catch { throw new Error('Choose a valid source image URL'); }
  if (source.protocol !== 'https:' || normalizedHost(source.hostname) !== canonicalHost) {
    throw new Error('Image imports must use HTTPS on the registered website domain');
  }
  const response = await input.fetcher(source, {
    method: 'GET', redirect: 'follow',
    headers: { accept: 'image/jpeg,image/png,image/webp,image/avif,image/gif', 'user-agent': 'WebXNI-Studio-Media-Import/1.0' },
  });
  const finalUrl = new URL(response.url || source.toString());
  if (normalizedHost(finalUrl.hostname) !== canonicalHost) throw new Error('Cross-domain image redirect blocked');
  if (!response.ok) throw new Error(`Image source returned ${response.status}`);
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']);
  const mimeType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
  if (!allowedTypes.has(mimeType)) throw new Error('Source is not a supported image');
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > maxImportBytes) throw new Error('Source image exceeds the 20 MB import limit');
  if (!response.body) throw new Error('Source image has no body');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxImportBytes) { await reader.cancel(); throw new Error('Source image exceeds the 20 MB import limit'); }
    chunks.push(value);
  }
  if (bytes === 0) throw new Error('Source image is empty');
  const body = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  const fallbackExtension: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif' };
  const pathName = decodeURIComponent(finalUrl.pathname.split('/').pop() || 'imported-image');
  const filename = pathName.includes('.') ? pathName : `${pathName}.${fallbackExtension[mimeType]}`;
  return { body, bytes, mimeType, filename, finalUrl: finalUrl.toString() };
}

async function readLimitedText(response: Response) {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > maxTextBytes) throw new Error('Response exceeded the 1 MB discovery limit');
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxTextBytes) {
      await reader.cancel();
      throw new Error('Response exceeded the 1 MB discovery limit');
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(body);
}

function decodeHtml(value: string) {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function tagText(html: string, tag: string) {
  const match = html.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match ? decodeHtml(match[1]).slice(0, 320) || null : null;
}

function attribute(tag: string, name: string) {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
}

function metaDescription(html: string) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (attribute(tag, 'name').toLowerCase() === 'description') return decodeHtml(attribute(tag, 'content')).slice(0, 320) || null;
  }
  return null;
}

function resolveHttpUrl(value: string, baseUrl: string) {
  try {
    const url = new URL(value, baseUrl);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function extractImages(html: string, pageUrl: string, canonicalHost: string): DiscoveredMedia[] {
  const found: DiscoveredMedia[] = [];
  for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
    const source = attribute(tag, 'src') || attribute(tag, 'data-src');
    if (!source || source.startsWith('data:')) continue;
    const url = resolveHttpUrl(source, pageUrl);
    if (!url) continue;
    found.push({
      url: url.toString(),
      sourcePage: pageUrl,
      altText: decodeHtml(attribute(tag, 'alt')).slice(0, 240),
      sameHost: normalizedHost(url.hostname) === canonicalHost,
    });
  }
  return found;
}

function extractInternalLinks(html: string, pageUrl: string, canonicalHost: string) {
  const links: string[] = [];
  for (const tag of html.match(/<a\b[^>]*>/gi) ?? []) {
    const url = resolveHttpUrl(attribute(tag, 'href'), pageUrl);
    if (!url || normalizedHost(url.hostname) !== canonicalHost) continue;
    url.hash = '';
    links.push(url.toString());
  }
  return [...new Set(links)];
}

function xmlLocations(xml: string) {
  return [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)]
    .map((match) => decodeHtml(match[1]))
    .filter(Boolean);
}

function pageRecord(url: string, html: string, source: DiscoveredPage['source']): DiscoveredPage {
  const parsed = new URL(url);
  return {
    url,
    path: `${parsed.pathname}${parsed.search}`,
    title: tagText(html, 'title'),
    headline: tagText(html, 'h1'),
    metaDescription: metaDescription(html),
    source,
  };
}

async function fetchText(fetcher: SiteFetcher, url: string, canonicalHost: string, accept: string) {
  const response = await fetcher(url, {
    method: 'GET',
    redirect: 'follow',
    headers: { accept, 'user-agent': 'WebXNI-Studio-Onboarding/1.0 (+read-only)' },
  });
  const finalUrl = new URL(response.url || url);
  if (normalizedHost(finalUrl.hostname) !== canonicalHost) throw new Error('Cross-domain redirect blocked');
  return { response, text: await readLimitedText(response), finalUrl: finalUrl.toString() };
}

export async function discoverExistingWebsite(input: {
  website: Pick<Website, 'id' | 'domain'>;
  fetcher: SiteFetcher;
  now?: Date;
}): Promise<SiteOnboardingDiscovery> {
  const { website, fetcher } = input;
  if (!isSafeRegisteredDomain(website.domain)) throw new Error('Registered website domain is not safe for discovery');
  const canonicalHost = normalizedHost(website.domain);
  const homepageUrl = `https://${website.domain}/`;
  const errors: string[] = [];
  const pages = new Map<string, DiscoveredPage>();
  const media = new Map<string, DiscoveredMedia>();
  const sitemapUrls = new Set<string>();
  const successfulSitemapUrls = new Set<string>();
  let homepageStatus: number | null = null;
  let robotsStatus: number | null = null;
  let robotsAllowsSampling = true;
  let homepageHtml = '';
  let homepageFinalUrl = homepageUrl;

  try {
    const homepage = await fetchText(fetcher, homepageUrl, canonicalHost, 'text/html');
    homepageStatus = homepage.response.status;
    homepageHtml = homepage.text;
    homepageFinalUrl = homepage.finalUrl;
    if (!homepage.response.ok || !homepage.response.headers.get('content-type')?.toLowerCase().includes('text/html')) {
      errors.push(`Homepage returned ${homepage.response.status} or a non-HTML response`);
    } else {
      pages.set(homepageFinalUrl, pageRecord(homepageFinalUrl, homepageHtml, 'homepage'));
      for (const image of extractImages(homepageHtml, homepageFinalUrl, canonicalHost)) media.set(image.url, image);
    }
  } catch (error) {
    errors.push(`Homepage: ${error instanceof Error ? error.message : 'request failed'}`);
  }

  let robotsText = '';
  try {
    const robots = await fetchText(fetcher, `https://${website.domain}/robots.txt`, canonicalHost, 'text/plain');
    robotsStatus = robots.response.status;
    if (robots.response.ok) {
      robotsText = robots.text;
      robotsAllowsSampling = !/user-agent:\s*\*[\s\S]*?disallow:\s*\/\s*(?:\r?\n|$)/i.test(robotsText);
      for (const match of robotsText.matchAll(/^sitemap:\s*(\S+)/gim)) {
        const url = resolveHttpUrl(match[1], homepageUrl);
        if (url && normalizedHost(url.hostname) === canonicalHost) sitemapUrls.add(url.toString());
      }
    }
  } catch (error) {
    errors.push(`robots.txt: ${error instanceof Error ? error.message : 'request failed'}`);
  }

  sitemapUrls.add(`https://${website.domain}/sitemap-index.xml`);
  sitemapUrls.add(`https://${website.domain}/sitemap.xml`);
  const discoveredPageUrls = new Set<string>();
  let sitemapFound = false;
  for (const sitemapUrl of [...sitemapUrls].slice(0, 4)) {
    try {
      const sitemap = await fetchText(fetcher, sitemapUrl, canonicalHost, 'application/xml,text/xml');
      if (!sitemap.response.ok || !/<(?:urlset|sitemapindex)\b/i.test(sitemap.text)) continue;
      sitemapFound = true;
      successfulSitemapUrls.add(sitemapUrl);
      const locations = xmlLocations(sitemap.text);
      if (/<sitemapindex\b/i.test(sitemap.text)) {
        for (const childUrl of locations.slice(0, 4)) {
          const parsed = resolveHttpUrl(childUrl, sitemapUrl);
          if (!parsed || normalizedHost(parsed.hostname) !== canonicalHost) continue;
          try {
            const child = await fetchText(fetcher, parsed.toString(), canonicalHost, 'application/xml,text/xml');
            if (child.response.ok) {
              successfulSitemapUrls.add(parsed.toString());
              for (const location of xmlLocations(child.text)) discoveredPageUrls.add(location);
            }
          } catch (error) {
            errors.push(`Sitemap child: ${error instanceof Error ? error.message : 'request failed'}`);
          }
        }
      } else {
        for (const location of locations) discoveredPageUrls.add(location);
      }
      break;
    } catch (error) {
      errors.push(`Sitemap: ${error instanceof Error ? error.message : 'request failed'}`);
    }
  }

  if (!sitemapFound && homepageHtml) {
    for (const link of extractInternalLinks(homepageHtml, homepageFinalUrl, canonicalHost)) discoveredPageUrls.add(link);
  }
  const safePageUrls = [...discoveredPageUrls]
    .map((value) => resolveHttpUrl(value, homepageFinalUrl))
    .filter((value): value is URL => Boolean(value) && normalizedHost(value!.hostname) === canonicalHost)
    .map((url) => { url.hash = ''; return url.toString(); })
    .filter((value, index, values) => values.indexOf(value) === index)
    .slice(0, maxPages);

  for (const url of safePageUrls) {
    if (!pages.has(url)) pages.set(url, {
      url, path: `${new URL(url).pathname}${new URL(url).search}`,
      title: null, headline: null, metaDescription: null,
      source: sitemapFound ? 'sitemap' : 'homepage-link',
    });
  }

  let sampled = pages.has(homepageFinalUrl) ? 1 : 0;
  if (robotsAllowsSampling) {
    for (const url of safePageUrls.filter((candidate) => candidate !== homepageFinalUrl).slice(0, maxSamplePages - sampled)) {
      try {
        const page = await fetchText(fetcher, url, canonicalHost, 'text/html');
        if (!page.response.ok || !page.response.headers.get('content-type')?.toLowerCase().includes('text/html')) continue;
        pages.set(url, pageRecord(url, page.text, sitemapFound ? 'sitemap' : 'homepage-link'));
        for (const image of extractImages(page.text, url, canonicalHost)) if (media.size < maxMedia) media.set(image.url, image);
        sampled += 1;
      } catch (error) {
        errors.push(`Sample page: ${error instanceof Error ? error.message : 'request failed'}`);
      }
    }
  }

  const pageRows = [...pages.values()].slice(0, maxPages);
  const mediaRows = [...media.values()].slice(0, maxMedia);
  const contentSignals = [...new Set(pageRows.flatMap((page) => [page.title, page.headline]).filter((value): value is string => Boolean(value)))].slice(0, 20);
  const homepageReady = homepageStatus !== null && homepageStatus >= 200 && homepageStatus < 400;
  return {
    websiteId: website.id,
    domain: website.domain,
    checkedAt: (input.now ?? new Date()).toISOString(),
    state: !homepageReady ? 'unavailable' : errors.length ? 'partial' : 'ready',
    homepageStatus,
    robotsStatus,
    robotsAllowsSampling,
    sitemapUrls: [...successfulSitemapUrls],
    pages: pageRows,
    media: mediaRows,
    contentSignals,
    errors: errors.slice(0, 12),
    limits: { pagesReturned: pageRows.length, pagesSampled: sampled, mediaReturned: mediaRows.length },
  };
}
