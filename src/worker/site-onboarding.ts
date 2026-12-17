import { boundedText, hostKey as normalizedHost, inScope, publicDomain as isSafeRegisteredDomain, publicGet, robotsFor, mapPath, sitemapCandidates, sitemapXml } from './public-site';
import type { DiscoveredMedia, DiscoveredPage, SiteOnboardingDiscovery, Website } from '../shared/types';

export type SiteFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const maxPages = 100;
const maxSamplePages = 5;
const maxMedia = 50;
const maxImportBytes = 20 * 1024 * 1024;

export async function fetchImportableAsset(input: {
  kind?: "image" | "video";
  allowPath?: (path: string) => boolean;
  website: Pick<Website, 'domain'>;
  sourceUrl: string;
  fetcher: SiteFetcher;
}) {
  if (!isSafeRegisteredDomain(input.website.domain)) throw new Error('Registered website domain is not safe for import');
  const canonicalHost = normalizedHost(input.website.domain);
  let source: URL;
  try { source = new URL(input.sourceUrl); } catch { throw new Error('Choose a valid source image URL'); }
  if (!inScope(source, canonicalHost)) throw new Error('Image imports must use HTTPS on the registered website domain');
  const video = input.kind === 'video';
  const { response, finalUrl } = await publicGet(input.fetcher, source, canonicalHost,
    video ? 'video/mp4,video/webm' : 'image/jpeg,image/png,image/webp,image/avif,image/gif', 'image', input.allowPath);
  if (!response.ok) throw new Error(`Image source returned ${response.status}`);
  const allowedTypes = video ? new Set(['video/mp4','video/webm']) : new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']);
  const mimeType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
  if (!allowedTypes.has(mimeType)) throw new Error(video ? 'Source is not a supported video' : 'Source is not a supported image');
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > maxImportBytes) throw new Error('Source file exceeds the 20 MB import limit');
  if (!response.body) throw new Error('Source file has no body');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxImportBytes) { await reader.cancel(); throw new Error('Source file exceeds the 20 MB import limit'); }
    chunks.push(value);
  }
  if (bytes === 0) throw new Error('Source file is empty');
  const body = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  const fallbackExtension: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif', 'video/webm': 'webm', 'video/mp4': 'mp4' };
  const pathName = decodeURIComponent(finalUrl.pathname.split('/').pop() || 'imported-image');
  const filename = pathName.includes('.') ? pathName : `${pathName}.${fallbackExtension[mimeType]}`;
  return { body, bytes, mimeType, filename, finalUrl: finalUrl.toString() };
}

export function fetchImportableImage(input: Parameters<typeof fetchImportableAsset>[0]) {
  return fetchImportableAsset({ ...input, kind: 'image' });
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
    .replace(/&#(\d+);/g, (_, code: string) => Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : '')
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
    if (!value || value.length > 2048) return null;
    const url = new URL(value, baseUrl);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function extractImages(html: string, pageUrl: string, canonicalHost: string): DiscoveredMedia[] {
  const found: DiscoveredMedia[] = [];
  const videos = [...html.matchAll(/<video\b[^>]*>(?:[\s\S]*?<\/video>)?/gi)]
    .flatMap(v => v[0].match(/<(?:video|source)\b[^>]*>/gi) ?? []);
  for (const tag of [...(html.match(/<img\b[^>]*>/gi) ?? []), ...videos]) {
    const source = attribute(tag, 'src') || attribute(tag, 'data-src');
    if (!source || source.startsWith('data:')) continue;
    const url = resolveHttpUrl(source, pageUrl);
    if (!url) continue;
    if (found.length >= maxMedia * 2) break;
    found.push({
      kind: /^<(video|source)\b/i.test(tag) ? 'video' : 'image',
      url: url.toString(),
      sourcePage: pageUrl,
      altText: decodeHtml(attribute(tag, 'alt')).slice(0, 240),
      sameHost: inScope(url, canonicalHost),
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

async function fetchText(fetcher: SiteFetcher, url: string, canonicalHost: string, accept: string, allows?: (path: string) => boolean) {
  const { response, finalUrl } = await publicGet(fetcher, new URL(url), canonicalHost, accept, 'page', allows);
  return { response, text: await boundedText(response), finalUrl: finalUrl.href };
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
  let sitemapUrls: ReturnType<typeof sitemapCandidates> = [];
  const successfulSitemapUrls = new Set<string>();
  let homepageStatus: number | null = null;
  let robotsStatus: number | null = null;
  let robotsAllowsSampling = true;
  let homepageHtml = '';
  let homepageFinalUrl = homepageUrl;

  let allows = (_path: string) => false;
  try {
    const robots = await robotsFor(fetcher, website.domain);
    robotsStatus = robots.status;
    allows = robots.allows;
    sitemapUrls = sitemapCandidates(robots.text, new URL(homepageUrl), canonicalHost);
  } catch (error) {
    errors.push(`robots.txt: ${error instanceof Error ? error.message : 'request failed'}`);
  }
  robotsAllowsSampling = allows('/');
  if (robotsAllowsSampling) {
    try {
      const homepage = await fetchText(fetcher, homepageUrl, canonicalHost, 'text/html', allows);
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
  }
  const discoveredPageUrls = new Set<string>();
  let sitemapFound = false;
  for (const {url,declared} of sitemapUrls) {
    const sitemapUrl=url.href;
    // Only an explicitly advertised XML file can be listed during a full
    // sampling block. Guessed files, redirects and children need crawl access.
    const advertisedIndex=declared&&!robotsAllowsSampling&&/^\/(?:wp-)?sitemap(?:[-_][\w-]+)?\.xml$/i.test(url.pathname);
    const mayRead=(path:string)=>mapPath(path)&&(allows(path)||advertisedIndex&&path===url.pathname);
    if(!mayRead(url.pathname))continue;
    try {
      const sitemap = await fetchText(fetcher, sitemapUrl, canonicalHost, 'application/xml,text/xml', mayRead);
      if (sitemap.response.status===429) {
        errors.push('Sitemap rate limit reached');
        break;
      }
      if (!sitemap.response.ok || !sitemapXml(sitemap.text)) continue;
      successfulSitemapUrls.add(sitemap.finalUrl);
      const locations = xmlLocations(sitemap.text);
      if(!locations.length)continue;
      if (/<sitemapindex\b/i.test(sitemap.text)) {
        for (const childUrl of locations.slice(0, 4)) {
          const parsed = resolveHttpUrl(childUrl, sitemap.finalUrl);
          const mayReadChild=(path:string)=>mapPath(path)&&allows(path);
          if (!parsed || !inScope(parsed,canonicalHost) || !mayReadChild(parsed.pathname+parsed.search)) continue;
          try {
            const child = await fetchText(fetcher, parsed.toString(), canonicalHost, 'application/xml,text/xml', mayReadChild);
            if (child.response.ok && sitemapXml(child.text)) {
              successfulSitemapUrls.add(child.finalUrl);
              for (const location of xmlLocations(child.text).slice(0, maxPages * 2)) discoveredPageUrls.add(location);
            }
          } catch (error) {
            errors.push(`Sitemap child: ${error instanceof Error ? error.message : 'request failed'}`);
          }
        }
      } else {
        for (const location of locations.slice(0, maxPages * 2)) discoveredPageUrls.add(location);
      }
      if(discoveredPageUrls.size){sitemapFound=true;break;}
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
    for (const url of safePageUrls.filter((candidate) => candidate !== homepageFinalUrl && allows(new URL(candidate).pathname + new URL(candidate).search)).slice(0, maxSamplePages - sampled)) {
      try {
        const page = await fetchText(fetcher, url, canonicalHost, 'text/html', allows);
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
  const homepageReady = pages.get(homepageFinalUrl)?.source === "homepage" && homepageStatus !== null && homepageStatus >= 200 && homepageStatus < 400;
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
