import type { SiteFetcher } from './site-onboarding';
export const hostKey = (host: string) => host.toLowerCase().replace(/^www\./, '');

export function publicDomain(domain: string) {
  // Restrict the scanner to pre-authorized DNS names, excluding numeric and
  // special-use names, ports, credentials, ambiguous URL parsing and IPs.
  const name = domain.toLowerCase();
  return name.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(name)
    && !/\.(localhost|local|test|example|invalid|internal|home|onion|arpa|lan)$/.test(name);
}
export function inScope(url: URL, domain: string) {
  return publicDomain(domain) && url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    hostKey(url.hostname) === hostKey(domain) && url.href.length < 2049;
}

export async function publicGet(fetcher: SiteFetcher, source: URL, domain: string, accept: string,
  purpose = 'page', allowPath: (path: string) => boolean = () => true) {
  const message = purpose === 'image' ? 'Cross-domain image redirect blocked' : 'Cross-domain redirect blocked';
  let url = new URL(source);
  const redirects: string[] = [];
  for (let attempt = 0; attempt <= 3; attempt++) {
    if (!inScope(url, domain)) throw new Error(message);
    if (!allowPath(url.pathname + url.search)) throw new Error('Path excluded by robots.txt');
    const response = await fetcher(url.toString(), {
      method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(10_000),
      headers: { accept, 'user-agent': 'WebXNI-Studio/2.0 (+https://webxni.com)' },
    });
    const finalUrl = new URL(response.url || url);
    if (!inScope(finalUrl, domain)) throw new Error(message);
    if (![301, 302, 303, 307, 308].includes(response.status)) return { response, finalUrl, redirects };
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) throw new Error('Redirect without location');
    redirects.push(url.href);
    url = new URL(location, url);
  }
  throw new Error('Too many redirects');
}

export async function boundedText(response: Response, limit = 1_000_000) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  if (Number(response.headers.get('content-length')) > limit) {
    await reader.cancel(); throw new Error('Response exceeded the discovery limit');
  }
  let total = 0, text = '';
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) { await reader.cancel(); throw new Error('Response exceeded the discovery limit'); }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

function crawlRules(text:string) {
  const rules: {agents:string[]; allow:boolean; path:string}[] = [];
  let agents: string[] = [], hasRules = false;
  for (const line of text.split(/\r?\n/).slice(0, 3000)) {
    const item = line.split('#')[0].match(/^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*$/i);
    if (!item) continue;
    const [, field, value] = item;
    if (field.toLowerCase() === 'user-agent') {
      if (hasRules) agents = [];
      agents.push(value.toLowerCase()); hasRules = false;
    } else if (agents.length) {
      hasRules = true;
      if (value) rules.push({agents, allow: field.toLowerCase() === 'allow', path: value.slice(0, 512)});
    }
  }
  return rules;
}
export function robotsPolicy(text: string, agent = 'webxni-studio') {
  const rules=crawlRules(text);
  const token = rules.some(r => r.agents.includes(agent)) ? agent : '*';
  const matches = rules.filter(r => r.agents.includes(token)).sort((a,b) =>
    b.path.length - a.path.length || Number(b.allow) - Number(a.allow));
  return (path: string) => {
    const rule = matches.find(({path: pattern}) => {
      const exact = pattern.endsWith('$');
      const parts = (exact ? pattern.slice(0, -1) : pattern).split('*');
      if (!path.startsWith(parts[0])) return false;
      let index = parts[0].length;
      for (const part of parts.slice(1)) {
        if (!part) continue;
        const pos = path.indexOf(part, index);
        if (pos < 0) return false;
        index = pos + part.length;
      }
      return !exact || index === path.length || parts.at(-1) === '';
    });
    return !rule || rule.allow;
  };
}

export async function robotsFor(fetcher: SiteFetcher, domain: string) {
  const result = await publicGet(fetcher, new URL(`https://${domain}/robots.txt`), domain, 'text/plain');
  const { response } = result;
  if (response.status >= 500 || [401, 403, 429].includes(response.status)) throw new Error('Unable to verify crawl policy');
  const text = response.ok ? await boundedText(response) : '';
  const root=crawlRules(text).filter(rule=>rule.agents.includes('*')&&rule.path==='/');
  const conflictingRoot=root.some(rule=>rule.allow)&&root.some(rule=>!rule.allow);
  return { status: response.status, text, allows: robotsPolicy(text),conflictingRoot };
}

// Try the site's own declarations first. WordPress core, its SEO plugins and
// static generators use different filenames. Keep page fetches bounded.
export function sitemapCandidates(text:string,site:URL,domain:string){
  const choices=new Map<string,{url:URL;declared:boolean;upgraded:boolean}>();
  const add=(value:string,declared:boolean)=>{
    let url:URL;
    try{url=new URL(value,site.origin);}catch{return;}
    const upgraded=declared&&url.protocol==='http:';
    if(upgraded)url.protocol='https:';
    if(!inScope(url,domain)||url.search||url.hash||!mapPath(url.pathname))return;
    if(choices.has(url.href)&&(!declared||upgraded))return;
    choices.set(url.href,{url,declared,upgraded});
  };
  for(const match of text.matchAll(/^[ \t]*sitemap[ \t]*:[ \t]*([^#\s]+)/gim)){
    add(match[1],true);
    if(choices.size===3)break;
  }
  for(const path of ['/sitemap.xml','/sitemap-index.xml','/sitemap_index.xml','/wp-sitemap.xml'])add(path,false);
  return [...choices.values()];
}
export function mapPath(path:string){
  return !/[?#]/.test(path)&&!/^\/(?:wp-admin|private|account|login|logout|api|admin|unsubscribe|auth)(?:\/|$)/i.test(path)&&
    (/\.(?:xml|xml\.gz)$/i.test(path)||/\/(?:wp-)?sitemap(?:[-_][\w-]+)?\/?$/i.test(path));
}
export function sitemapXml(text:string){
  let prefix=text.slice(0,16384).trimStart();
  for(let n=0;n<16;n++){
    const end=prefix.startsWith('<?')?'?>':prefix.startsWith('<!--')?'-->':null;
    if(!end)break;
    const pos=prefix.indexOf(end);
    if(pos<0)return false;
    prefix=prefix.slice(pos+end.length).trimStart();
  }
  return /^<(?:urlset|sitemapindex)(?:\s|>)/i.test(prefix);
}
