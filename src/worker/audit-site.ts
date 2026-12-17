import {parse,type DefaultTreeAdapterMap} from 'parse5';
import {allowedAuditPath,checksFor,labFindings,publicTaskPath} from './lab';
import type {Finding,Snapshot,CrawlSample,SiteAudit} from '../shared/audits';
import {boundedText,inScope,publicGet,robotsFor,robotsPolicy,sitemapCandidates,sitemapXml,mapPath} from './public-site';
import {network,type Site} from './sites';
import type {Env} from './router';
import {digest,fail,rate} from './policy';
import {inspectPhoneLinks} from './phone-links';
import {snapshots} from './measurements';

type Element=DefaultTreeAdapterMap['element'];
type Parent=DefaultTreeAdapterMap['parentNode'];
const attr=(e:Element|undefined,n:string)=>e?.attrs.find(a=>a.name===n)?.value??'';
const has=(e:Element,name:string)=>e.attrs.some(a=>a.name===name);
function walk(parent:Parent,nodes:Element[]=[],depth=0){
  if(depth>90||nodes.length>20000)return nodes;
  for(const node of parent.childNodes)if('tagName' in node){
    nodes.push(node);walk(node,nodes,depth+1);
  }
  return nodes;
}
export function content(parent?:Parent,depth=0):string {
  if(!parent||depth>90)return '';
  return parent.childNodes.map(n=>'tagName'in n?['style','script','svg','template','noscript'].includes(n.tagName)||has(n,'hidden')?'':content(n,depth+1):'value'in n?n.value:'').join(' ').replace(/\s+/g,' ').trim();
}
const safe=(value:string)=>value.replace(/\s+/g,' ').slice(0,350);
function analyze(html:string,url:URL,domain:string){
  const doc=parse(html),els=walk(doc);
  const by=(tag:string)=>els.filter(e=>e.tagName===tag),first=(tag:string)=>els.find(e=>e.tagName===tag);
  const heading=first('h1'),main=first('main');
  const description=attr(by('meta').find(e=>attr(e,'name').toLowerCase()==='description'),'content');
  const canonical=attr(by('link').find(e=>attr(e,'rel').toLowerCase().split(/\s+/).includes('canonical')),'href');
  const title=content(first('title'));
  const text=content(main??first('body'));
  const insecureForms=by('form').filter(form=>/^http:\/\//i.test(attr(form,'action').trim())).length;
  const controls=els.filter(e=>['input','select','textarea'].includes(e.tagName)&&!['hidden','submit','reset','button'].includes(attr(e,'type').toLowerCase())&&!has(e,'hidden'));
  const labels=new Set(by('label').map(e=>attr(e,'for')).filter(Boolean));
  function insideLabel(e:Element):boolean{
    for(let n=e.parentNode;n&&'tagName'in n;n=n.parentNode)if(n.tagName==='label'&&(!attr(n,'for')||attr(n,'for')===attr(e,'id')))return true;
    return false;
  }
  const unlabeled=controls.filter(e=>!attr(e,'aria-label').trim()&&!attr(e,'aria-labelledby').trim()&&!labels.has(attr(e,'id'))&&!insideLabel(e));
  const links=new Set<string>();
  let contactLink=false,serviceLink=false,locationLink=false;
  const anchors=by('a'),phoneLinks=inspectPhoneLinks(anchors,content);
  for(const a of anchors){
    const href=attr(a,'href').trim();
    if(/^(tel:|mailto:)/i.test(href))contactLink=true;
    try {
      const target=new URL(href,url);
      if(!href||!inScope(target,domain)||target.search||target.pathname===url.pathname||
        !/^\/[A-Za-z0-9_/-]{0,180}$/.test(target.pathname)||/^\/(api|wp-|admin|cdn-cgi|logout|login|cart|checkout|unsubscribe|account)/i.test(target.pathname))continue;
      links.add(target.pathname);
      const v=target.pathname+' '+content(a);
      if(/contact|quote|estimate|book|consulta/i.test(v))contactLink=true;
      if(/services?|products?|servicios?|repair|remodel|installation/i.test(v))serviceLink=true;
      if(/locations?|areas?|cities|nearby|zonas?|direcci[oó]n/i.test(v))locationLink=true;
    }catch{/* Not a usable public link. */}
  }
  const types=new Set<string>();let bad=0;
  function take(node:unknown,depth=0){
    if(depth>12||!node||typeof node!=='object')return;
    if(Array.isArray(node)){node.forEach(x=>take(x,depth+1));return;}
    const v=node as Record<string,unknown>;
    if(v['@type'])for(const t of [v['@type']].flat())if(typeof t==='string'&&/^[a-zA-Z0-9-]+$/.test(t))types.add(t);
    if(v['@graph'])take(v['@graph'],depth+1);
  }
  for(const schema of by('script').filter(s=>attr(s,'type').toLowerCase()==='application/ld+json')){
    try{take(JSON.parse(content(schema)));}catch{bad++;}
  }
  const noindex=by('meta').some(m=>/^(robots|googlebot)$/i.test(attr(m,'name'))&&/\b(noindex|none)\b/i.test(attr(m,'content')));
  const images=by('img');
  return {insecureForms,stats:{title:safe(title),description:safe(description),headline:safe(content(heading)),canonical:safe(canonical),noindex,
    words:text.split(/\s+/).filter(Boolean).length,headings:by('h1').length,main:!!main,language:attr(first('html'),'lang').slice(0,20),structuredTypes:[...types].slice(0,35),
    invalidStructured:bad,internalLinks:links.size,images:images.length,missingAlt:images.filter(e=>!has(e,'alt')).length,unlabeledControls:unlabeled.length,
    untabbableUnlabeled:unlabeled.filter(e=>/^-[1-9]\d*$/.test(attr(e,'tabindex').trim())).length,
    phoneLinks,contactLink,serviceLink,locationLink},links:[...links],sampleText:text.slice(0,4500)};
}

export async function publicEvidence(env:Env,site:Site,path:string,policy?:Awaited<ReturnType<typeof robotsFor>>,pinPath=false) {
  network(site);
  const fetcher=env.SITE_FETCH??fetch,host=site.canonical_domain;
  const robots=policy??await robotsFor(fetcher,host);
  const url=new URL('https://'+host+allowedAuditPath(path));
  if(!robots.allows(path))fail(403,'This URL is excluded by the site crawl policy');
  const start=Date.now();
  const allowed=(v:string)=>robots.allows(v)&&publicTaskPath(v)&&(!pinPath||v===path);
  const {response,finalUrl,redirects}=await publicGet(fetcher,url,host,'text/html','page',allowed);
  if(!allowed(finalUrl.pathname+finalUrl.search))fail(403,'Discover the final public URL before preparing a change.');
  const ms=Date.now()-start;
  if(!response.ok||!response.headers.get('content-type')?.includes('text/html'))fail(502,'Public HTML unavailable. HTTP '+response.status);
  const html=await boundedText(response);
  const parsed=analyze(html,finalUrl,host);
  const header=(k:string)=>response.headers.get(k)?.trim()??'';
  const protections={https:finalUrl.protocol==='https:',
    transport:/\bmax-age\s*=\s*[1-9]\d*\b/i.test(header('strict-transport-security')),
    noSniff:/^nosniff$/i.test(header('x-content-type-options')),
    framePolicy:/^(deny|sameorigin)$/i.test(header('x-frame-options'))||/(?:^|;)\s*frame-ancestors\s+[^;]+/i.test(header('content-security-policy')),
    referrerPolicy:!!header('referrer-policy'),insecureForms:parsed.insecureForms};
  return {robots,protections,htmlHash:await digest(html),url:finalUrl,redirects:redirects.length,status:response.status,ms,bytes:new TextEncoder().encode(html).length,
    noindex:/\b(noindex|none)\b/i.test(response.headers.get('x-robots-tag')??''),...parsed};
}
// Only the caller's site and pre-authorized paths. A redirect must preserve
// that path (including for the www alias). One robots read covers this task.
export async function sourceReview(env:Env,site:Site,path:string,sources:string[]=[]){
  const primary=await publicEvidence(env,site,path,undefined,true);
  const records=[primary];
  for(const extra of sources)records.push(await publicEvidence(env,site,extra,primary.robots,true));
  return records;
}
export async function observe(env:Env,site:Site,path='/'):Promise<Snapshot>{
  const fetcher=env.SITE_FETCH??fetch,host=site.canonical_domain;
  const data=await publicEvidence(env,site,path);
  const {robots,url,stats}=data;
  let sitemap:Snapshot['sitemap']=null;
  const mayRead=(p:string)=>mapPath(p)&&robots.allows(p);
  for(const {url:mapUrl,declared,upgraded} of sitemapCandidates(robots.text,url,host)){
    if(!mayRead(mapUrl.pathname))continue;
    try{
      const {response,finalUrl}=await publicGet(fetcher,mapUrl,host,'application/xml,text/xml','page',mayRead);
      const answer={url:finalUrl.origin+finalUrl.pathname,status:response.status,locations:0,index:false,declared,...(upgraded?{upgraded:true}:{})};
      if(!response.ok){
        await response.body?.cancel();
        sitemap??=answer;
        if([429,401,403].includes(response.status))break;
        continue;
      }
      const xml=await boundedText(response,900000);
      if(!sitemapXml(xml)){sitemap??=answer;continue;}
      const locations=xml.match(/<loc(?:\s[^>]*)?>/gi)?.length??0;
      sitemap={...answer,locations,index:/<sitemapindex\b/i.test(xml)};
      if(locations>0)break;
    }catch{/* A failed candidate does not establish that a sitemap is absent. */}
  }
  const planned=[...new Set([/contact|estimate/,/location|area/,/service|repair/].map(r=>data.links.find(x=>r.test(x))).concat(data.links))]
    .filter((x):x is string=>!!x&&robots.allows(x)).slice(0,5);
  const linkSample:CrawlSample[]=[];
  for(const link of planned){
    try{
      const {response,finalUrl,redirects}=await publicGet(fetcher,new URL(link,url),host,'text/html','page',robots.allows);
      const child=response.ok&&response.headers.get('content-type')?.includes('text/html')?
        analyze(await boundedText(response,650000),finalUrl,host).stats:null;
      linkSample.push({path:link,status:response.status,redirects:redirects.length,canonical:child?.canonical??'',heading:child?.headline??'',words:child?.words??0});
    }catch{linkSample.push({path:link,status:0,redirects:0,canonical:'',heading:'',words:0});}
  }
  const agents=Object.fromEntries(['Googlebot','Bingbot','OAI-SearchBot','ChatGPT-User','GPTBot','Claude-SearchBot','ClaudeBot'].map(a=>
    [a,robotsPolicy(robots.text,a.toLowerCase())(path)]));
  return {...stats,htmlHash:data.htmlHash,protections:data.protections,checkedAt:new Date().toISOString(),url:url.origin+url.pathname,status:data.status,redirects:data.redirects,
    noindex:data.noindex||stats.noindex,responseMs:data.ms,htmlBytes:data.bytes,robots:{status:robots.status,agents,conflictingRoot:robots.conflictingRoot},sitemap,linkSample};
}
const guide='https://developers.google.com/search/docs/';
export function recommendations(p:Snapshot):Finding[]{
  const findings:Finding[]=[];
  const add=(code:string,priority:Finding['priority'],area:Finding['area'],title:string,evidence:string,change:string,metric:string,
    reference?:string,patch?:Partial<Finding>)=>findings.push({code,priority,area,title,evidence,change,metric,source:'Public HTML',
      url:p.url,reference:reference?guide+reference:undefined,...patch});
  if(!p.robots.agents.Googlebot||p.noindex)add('indexing','high','indexing','Check intended search visibility',
    'Googlebot allowed by robots.txt = '+String(p.robots.agents.Googlebot)+', noindex = '+String(p.noindex),
    'Confirm that the page should be public before reviewing the exclusion rule. Keep intentional exclusions.','Indexed status in Search Console','crawling-indexing/robots/intro');
  if(p.robots.conflictingRoot)add('robots-conflict','medium','indexing','Review conflicting default crawl rules',
    'The wildcard user agent has both Allow and Disallow for the root path. Equal rules can give inconsistent signals to crawlers.',
    'Confirm the intended scope and reconcile the origin file with the rules added by the hosting provider. Preserve protected paths and bot-specific restrictions.',
    'Crawl status in Search Console','crawling-indexing/robots/intro');
  if(!p.canonical||p.canonical!==p.url)add('canonical','medium','indexing','Confirm the preferred page address',
    'Declared canonical '+(p.canonical||'missing')+', final address '+p.url,'Check the canonical and internal links against the preferred public URL.','Google-selected canonical','crawling-indexing/consolidate-duplicate-urls');
  if(!p.sitemap?.locations)add('sitemap','medium','indexing','Verify sitemap discovery',p.sitemap?'Sitemap HTTP '+p.sitemap.status+', zero locations detected':'No readable same-domain sitemap',
    'Check the sitemap location and submit the verified file to Search Console.','Discovered URLs','crawling-indexing/sitemaps/overview');
  else if(p.sitemap.upgraded)add('sitemap-https','low','indexing','Use HTTPS in the sitemap declaration',
    'The robots file uses HTTP. The HTTPS address '+p.sitemap.url+' returned '+p.sitemap.locations+' entries.',
    'Replace the HTTP sitemap reference with the verified HTTPS address. Check submitted URLs and preserve the current crawl policy.',
    'Sitemap fetch status in Search Console','crawling-indexing/sitemaps/overview');
  else if(p.sitemap.declared===false)add('sitemap-declaration','low','indexing','List the working sitemap in robots.txt',
    'Found '+p.sitemap.url+' with '+p.sitemap.locations+' entries at a standard location. No working declaration was confirmed.',
    'Review the current sitemap declarations and list the verified public XML URL once. Preserve crawl restrictions.',
    'Submitted and discovered URLs','crawling-indexing/sitemaps/overview');
  if(!p.headline||p.words<40)add('visible-text','high','discoverability','Make the main answer readable in HTML',
    p.words+' visible words in the extracted HTML, '+p.headings+' primary headings','Check rendered and initial HTML. Include the primary service, location and next step as text where relevant.',
    'Rendered page and indexed text','appearance/ai-features');
  const phones=p.phoneLinks;
  if(phones && (phones.placeholders||phones.mismatches)){
    add('phone-routing','high','contact links','Confirm where the call buttons lead',
      'Phone links inspected in HTML · '+phones.inspected+' of '+phones.links+'. Possible placeholders · '+phones.placeholders+'. Numbers differing from their labels · '+phones.mismatches+'.',
      'Inspect the flagged links on desktop and mobile. Confirm the intended number and any dynamic tracking with the business before editing the link or label.',
      'Flagged destinations after the next audit. Compare verified call receipts separately.');
  }
  if(p.protections?.insecureForms)add('form-transport','high','security','Use HTTPS for form submissions',
    p.protections.insecureForms+' form actions explicitly use HTTP. No forms were submitted.',
    'Confirm the approved secure destination with the owner and check the form in staging before publishing.','Forms with explicit HTTP actions');
  if(p.protections&&(!p.protections.noSniff||!p.protections.framePolicy)){
    const labels=[...(!p.protections.noSniff?['content type protection']:[]),...(!p.protections.framePolicy?['frame policy']:[])];
    add('response-policy','low','security','Review browser protections with the site owner',
      'The sampled HTTPS response did not show '+labels.join(' or ')+'. This is a configuration observation.',
      'Check intended embeds and file types. Test suitable browser policies in preview before approving any change.',
      'Expected response policies on the page',undefined,{source:'HTTPS response'});
  }
  if(!p.main||!p.language||p.missingAlt||p.unlabeledControls>(p.hiddenUnlabeled??0))add('accessible','medium','accessibility','Review accessible names and page structure',
    'Images without alt '+p.missingAlt+', controls to check for labels '+(p.unlabeledControls-(p.hiddenUnlabeled??0))+', main '+p.main+', language '+(p.language||'missing'),
    'Label controls, identify the main content and use meaningful alt text for information. Use empty alt for purely decorative images.','Unlabeled controls and images without alt');
  if(p.invalidStructured||!p.structuredTypes.length)add('schema',p.invalidStructured?'medium':'low','structured data','Review structured data against visible facts',
    p.invalidStructured+' invalid JSON-LD scripts, '+p.structuredTypes.length+' top-level types','Validate JSON syntax and add only eligible entities that describe visible, verified facts.','Valid items in Rich Results Test','appearance/structured-data/intro-structured-data');
  const broken=p.linkSample.filter(x=>x.status===0||x.status>=400);
  if(broken.length)add('links','medium','discoverability','Inspect failed internal link samples',broken.map(x=>x.path+' '+(x.status||'unverified')).join(', '),
    'Check each response and update incorrect links to the final working address.','Failed internal link samples');
  if(!p.serviceLink||!p.locationLink||!p.contactLink)add('journey','low','discoverability','Check how visitors reach services and contact details',
    'Link signals for services '+p.serviceLink+', locations '+p.locationLink+', contact '+p.contactLink,
    'Check whether service coverage, location and contact are clear on this page. Add missing links only where useful.','Contact visits and qualified leads','appearance/ai-features');
  if(p.htmlBytes>250000||p.responseMs>900)add('delivery','medium','performance','Inspect first response and page weight',
    'Worker fetch to headers '+p.responseMs+' ms, decoded HTML '+p.htmlBytes+' bytes',
    'Check caching and unused markup. Compare a mobile performance trace before and after any change.','HTML bytes, time to headers and field LCP when available');
  if(p.redirects||p.linkSample.some(x=>x.redirects))add('redirect','low','indexing','Update links to final URLs',
    'Page redirects '+p.redirects+', sampled links with redirects '+p.linkSample.filter(x=>x.redirects).length,'Check redirects and point internal links at the final canonical URLs.','Redirect count');
  if(!p.description)add('description','medium','content','Write a concise page summary','Meta description not present',
    'Summarize the page and its verified offer in one or two sentences.','Search click-through rate');
  const suffix=p.title.match(/\s[|–—]\s.+$/)?.[0]??'';
  const suggested=(p.headline+suffix).trim();
  if(!p.title||(p.headline&&suggested!==p.title&&suggested.length<=160&&!p.headline.includes('\n'))){
    add('title-test',p.title?'low':'high','content',p.title?'Test a title closer to the visible heading':'Add a descriptive title',
      'Current title “'+p.title+'” and H1 “'+p.headline+'”',
      suggested?'Review “'+suggested+'” as a title variant. Check relevance to the current query mix.':'Write a title that accurately describes the page.',
      'Search Console clicks and CTR over 28 days','appearance/title-link',suggested&&suggested.length<=160?{field:'title',value:suggested}:undefined);
  }
  return findings;
}
export async function auditPage(env:Env,site:Site,path:string,runType:'scheduled'|'manual'='manual'):Promise<SiteAudit>{
  network(site);
  const db=env.WEBXNI_DB!;
  await rate(db,'public-audit:'+site.id,12,3600);
  const page=await observe(env,site,path);
  const checks=await checksFor(db,site.id,path);
  // Keep the raw HTML count. Only corroborated human lab reports on the
  // exact bytes and both widths can distinguish a layout-hidden control.
  if(page.unlabeledControls&&page.untabbableUnlabeled===page.unlabeledControls&&page.htmlHash&&checks.length===2&&checks.every(c=>c.source==='import'&&
    c.report.url===page.url&&c.report.htmlHash===page.htmlHash&&!c.report.network.failed&&!c.report.rendering.errors&&
    c.report.rendering.hiddenUnlabeled===page.unlabeledControls&&!c.report.accessibility.violations.some(v=>/label|name/.test(v.id))))
    page.hiddenUnlabeled=page.unlabeledControls;
  const findings=recommendations(page);
  findings.push(...labFindings(page,checks));
  const data=await snapshots(db,site.id,28);
  for(const item of data.channels){
    if(Date.parse(item.syncTime.replace(' ','T')+'Z')<Date.now()-10*86400000)continue;
    const current=item.segments.filter(s=>s.path===path);
    if(item.provider==='gsc'){
      const row=current.find(x=>Number(x.impressions)>=50&&Number(x.clicks)===0);
      if(row)findings.push({source:'Search Console',area:'content',priority:'medium',url:page.url,code:'gsc-intent',title:'Review what searchers expected',
        evidence:row.impressions+' impressions, no clicks for “'+row.query+'” on '+row.device+' from '+item.starts+' to '+item.ends,
        change:'Compare the query with the title, snippet and opening answer. Keep only claims supported by the page.',metric:'Clicks and CTR by query and device'});
    }
    if(item.provider==='ga4'){
      const row=current.find(x=>Number(x.sessions)>=30&&Number(x.engagedSessions)<Number(x.sessions)*.25);
      if(row)findings.push({source:'Google Analytics',area:'content',priority:'medium',url:page.url,code:'ga4-engagement',title:'Check the landing experience',
        evidence:row.engagedSessions+' engaged sessions out of '+row.sessions+' on '+row.device+' for '+item.starts+' to '+item.ends,
        change:'Compare the source campaign with the first visible message and call to action. Review mobile layout.',metric:'Engaged sessions and key events'});
    }
    if(item.provider==='clarity'){
      const row=current.find(x=>/dead|rage|error/i.test(String(x.metric))&&Object.entries(x).some(([k,v])=>/count/i.test(k)&&Number(v)>0));
      if(row)findings.push({source:'Microsoft Clarity',area:'accessibility',priority:'medium',url:page.url,code:'clarity-friction',title:'Check a recorded interaction problem',
        evidence:JSON.stringify(row).slice(0,330)+' · '+item.ends,change:'Inspect this page in Clarity for misleading or broken controls and reproduce before changing them.',metric:'Clarity error and dead click counts'});
    }
  }
  const order={high:0,medium:1,low:2};
  findings.sort((a,b)=>order[a.priority]-order[b.priority]);
  const score=Math.max(0,100-findings.reduce((n,f)=>n+(f.priority==='high'?18:f.priority==='medium'?7:2),0));
  const id=crypto.randomUUID(),runId=crypto.randomUUID();
  const result={id,page,findings,score,browserChecks:checks.map(c=>c.id)};
  await db.batch([
    db.prepare("INSERT INTO optimization_runs(id,run_type,business_id,status,websites_checked,findings_created,completed_at) VALUES(?,?,?,'completed',1,?,CURRENT_TIMESTAMP)")
      .bind(runId,runType,site.business_id,findings.length),
    db.prepare("INSERT INTO seo_audits(id,run_id,website_id,status,score,summary_json) VALUES(?,?,?,'completed',?,?)")
      .bind(id,runId,site.id,score,JSON.stringify(result)),
    ...path==='/'?[db.prepare("UPDATE seo_recommendations SET status='resolved' WHERE website_id=? AND status='open'").bind(site.id),
      ...findings.map(f=>db.prepare(`INSERT INTO seo_recommendations(id,website_id,audit_id,code,category,severity,title,recommendation,evidence)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(website_id,code) DO UPDATE SET audit_id=excluded.audit_id,title=excluded.title,
        severity=excluded.severity,recommendation=excluded.recommendation,evidence=excluded.evidence,status='open',updated_at=CURRENT_TIMESTAMP`)
        .bind(crypto.randomUUID(),site.id,id,f.code,
          f.area==='content'?'content':f.area==='structured data'?'structured_data':f.area==='discoverability'?'ai_visibility':'technical',
          f.priority==='high'?'critical':f.priority==='medium'?'warning':'opportunity',f.title,f.change,f.evidence))]:[],
  ]);
  return result;
}
export async function latestAudit(db:D1Database,id:string,auditId?:string){
  const data=await db.prepare(`SELECT summary_json FROM seo_audits WHERE website_id=? AND status='completed'
    AND json_type(summary_json,'$.findings')='array' AND (? IS NULL OR id=?) ORDER BY rowid DESC LIMIT 1`)
    .bind(id,auditId??null,auditId??null).first<string>('summary_json');
  return data?JSON.parse(data) as SiteAudit:null;
}
