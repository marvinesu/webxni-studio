import {useEffect,useState} from 'react';
import type {HomeSample,PriorityView,ReviewFocus,SiteSignals} from '../shared/priorities';
import {call,errorMessage,time,type SiteRow} from './live';
import './priorities.css';

const categories={
  attention:'Needs review',availability:'Homepage errors',inbox:'Leads and alerts',contact:'Phone links',
  discovery:'Search and accessibility',speed:'Loading speed',security:'Security',content:'Articles',all:'All verified sites',
};
type Filter=keyof typeof categories;
type Group=Exclude<Filter,'attention'|'all'>;
type Item={group:Group; rank:number; label:string; why:string; next:string; tab:string; action:string; when?:string};
type Row={site:SiteRow; signals:SiteSignals; items:Item[]};
const date=(v:string)=>new Date(v.slice(0,10)+'T00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
const n=(v:number)=>v.toLocaleString('en-US');
const pct=(a:number,b:number)=>(100*a/b).toLocaleString('en-US',{maximumFractionDigits:2})+'%';
const span=(s:{starts:string;ends:string})=>date(s.starts)+' – '+date(s.ends);
const link=(s:SiteRow,tab:string)=>'/?site='+encodeURIComponent(s.id)+'&tab='+tab;
const stale=(end:string)=>Date.now()-Date.parse(end.slice(0,10)+'T00:00Z')>=9*86400000;

function nextCheck(sample:HomeSample) {
  const major=Object.entries(sample.codes||{}).sort((a,b)=>b[1]-a[1])[0]?.[0];
  if(major==='500')return 'Check the application and hosting error logs at the origin. Compare recent changes with the affected dates.';
  if(major==='521')return 'Check whether the origin web server was accepting Cloudflare connections on the affected dates.';
  if(major==='522'||major==='524')return 'Check connection timeouts, origin response times and hosting resource usage on the affected dates.';
  if(major==='525'||major==='526')return 'Check the origin hostname, certificate and TLS configuration with the host. Keep certificate verification enabled.';
  return 'Inspect the server logs for the affected dates and recheck the homepage before proposing a change.';
}

function issues(s:SiteSignals): Item[] {
  const tasks:Item[]=[];
  const {home,response,posts,audit,inbox,speed}=s;
  const insights={tab:'insights',action:'SEO & insights'};
  if(inbox.deliveryIssues)tasks.push({group:'inbox',rank:120,label:'Check notification delivery',
    why:n(inbox.deliveryIssues)+' delayed, bounced, failed or unconfirmed '+(inbox.deliveryIssues===1?'notification.':'notifications.'),
    next:'Check the latest receipt before retrying. The lead remains in the private inbox.',tab:'inbox',action:'Forms & alerts'});
  if(response && response.status>=400)tasks.push({group:'availability',rank:115,label:'Check the homepage response',
    why:'The latest individual check returned HTTP '+response.status+'.',when:response.checkedAt,
    next:'Verify the intended address and check hosting before changing the page.',...insights});
  if(inbox.fresh||inbox.pending)tasks.push({group:'inbox',rank:110,label:inbox.pending?'Review incoming submissions':'Follow up with new leads',
    why:[inbox.fresh&&n(inbox.fresh)+(inbox.fresh===1?' new lead':' new leads'),inbox.pending&&n(inbox.pending)+(inbox.pending===1?' submission':' submissions')+' waiting for review'].filter(Boolean).join(' · ')+'.',
    next:inbox.pending?'Separate real requests from tests before admitting them to the inbox.':'Confirm the inquiry, assign a team member and record the next step.',
    tab:'leads',action:'Review inbox'});
  if(s.broken)tasks.push({group:'discovery',rank:104,label:'Review missing public pages',
    why:n(s.broken)+(s.broken===1?' saved URL check':' saved URL checks')+' returned HTTP 404.',when:s.brokenAt??undefined,
    next:'Check the latest result, internal links, sitemap and page intent before considering a redirect.',...insights});
  if(audit?.noindex)tasks.push({group:'discovery',rank:103,label:'Confirm indexing intent',
    why:'The homepage audit detected a noindex directive.',when:audit.checkedAt,
    next:'Confirm the owner wants the page in search before changing any directive.',...insights});
  if(audit){
    const has=(code:typeof audit.flags[number])=>audit.flags.includes(code);
    if(has('phone-routing'))tasks.push({group:'contact',rank:113,label:'Verify phone destinations',
      why:'The homepage HTML contains a possible placeholder or a link that disagrees with its label.',when:audit.checkedAt,
      next:'Check the phone link details in the site report. Confirm the intended routing and any tracking with the business before making changes.',...insights});
    if(has('form-transport'))tasks.push({group:'security',rank:130,label:'Check form privacy before accepting submissions',
      why:'A form included an explicit HTTP destination in the homepage HTML.',when:audit.checkedAt,
      next:'Confirm the authorized HTTPS destination with the business. Check with synthetic details in preview only.',...insights});
    if(has('response-policy'))tasks.push({group:'security',rank:35,label:'Review browser protection headers',
      why:'The response lacked a detected frame policy or content type protection.',when:audit.checkedAt,
      next:'Check the audit for the specific header and confirm any intended embeds. Test changes in preview. This observation alone does not establish a breach.',...insights});
    if(!audit.noindex&&has('indexing'))tasks.push({group:'discovery',rank:103,label:'Review Googlebot access',
      why:'The homepage audit flagged a search visibility restriction.',when:audit.checkedAt,
      next:'Confirm the intended audience. Keep private paths excluded and check the public URL in Search Console.',...insights});
    if(has('robots-conflict'))tasks.push({group:'discovery',rank:93,label:'Reconcile conflicting crawl rules',
      why:'The default robots.txt rules both allow and disallow the root path.',when:audit.checkedAt,
      next:'Compare the hosting provider and origin rules. Preserve bot-specific restrictions and private paths.',...insights});
    if(has('visible-text'))tasks.push({group:'discovery',rank:88,label:'Check what search engines can read',
      why:'The initial homepage HTML lacked a primary heading or had fewer than 40 visible words.',when:audit.checkedAt,
      next:'Compare the initial HTML with the rendered page. Check whether the service, location and next step are readable before adding copy.',...insights});
    if(has('delivery')&&typeof audit.responseMs==='number'&&typeof audit.htmlBytes==='number')tasks.push({group:'speed',rank:48,label:'Check homepage delivery',
      why:'A single audit observed '+n(audit.responseMs)+' ms to headers and '+n(audit.htmlBytes)+' bytes of decoded HTML.',when:audit.checkedAt,
      next:'Repeat the request and review page weight and caching. Compare field observations separately.',...insights});
  }
  if(home?.serverErrors)tasks.push({group:'availability',rank:(stale(home.ends)?25:85)+Math.min(15,home.serverErrors/home.requests*100),
    label:'Investigate homepage errors',why:n(home.serverErrors)+' of '+n(home.requests)+' requests returned 5xx ('+pct(home.serverErrors,home.requests)+').',
    when:home.ends,next:stale(home.ends)?'Refresh traffic before acting on this older period.':nextCheck(home),...insights});
  if(s.drafts)tasks.push({group:'content',rank:80,label:'Review private copy',
    why:n(s.drafts)+(s.drafts===1?' article is':' articles are')+' in Draft or Review.',
    next:'Open Reading view. Compare related pages, research and prior versions before preparing a page.',tab:'blog',action:'Open Blog'});
  if(posts?.flagged)tasks.push({group:'content',rank:75,label:'Compare WordPress posts',
    why:n(posts.flagged)+' of '+n(posts.checked)+' public records have overlapping text, titles or addresses, or possible placeholder content.',
    when:posts.checkedAt,next:'Compare the original IDs, traffic and links before editing an existing post or adding another.',...insights});
  if(speed && speed.total>=100 && speed.good/speed.total<0.75)tasks.push({group:'speed',rank:60-speed.good/speed.total,
    label:'Check main content loading',why:pct(speed.good,speed.total)+' good Largest Contentful Paint observations.',
    when:speed.ends,next:'Check mobile images, font loading and response time in a fresh browser test. Compare the next 28 days.',...insights});
  if(audit?.accessibility)tasks.push({group:'discovery',rank:50,label:'Review accessible navigation and forms',
    why:'The last homepage audit flagged a medium or high priority accessibility issue.',when:audit.checkedAt,
    next:'Inspect the reported elements. Check keyboard and screen reader behavior before preparing a draft.',...insights});
  return tasks.sort((a,b)=>b.rank-a.rank);
}

function Evidence({signals:s}:{signals:SiteSignals}){
  const {home,response,speed}=s;
  return <div className="wpq-evidence">
    <section><h3>Homepage requests</h3>
      {home?<><p>{span(home)} · UTC</p>
        <p><strong>{n(home.serverErrors)} / {n(home.requests)}</strong> returned 5xx ({pct(home.serverErrors,home.requests)}).</p>
        {home.codes && Object.keys(home.codes).length>0 && <ul>{Object.entries(home.codes).sort((a,b)=>b[1]-a[1]).map(([k,v])=>
          <li key={k}>HTTP {k} · {n(v)}</li>)}</ul>}
        {home.peak&&<p>Highest error count · {n(home.peak.count)} on {date(home.peak.date)} UTC</p>}
        {home.errorSummary&&<>
          <p>Origin 5xx · {n(home.errorSummary.originErrors)}<br/>No origin status · {n(home.errorSummary.noOriginStatus)}
            {home.errorSummary.otherOrigin>0&&<><br/>Other origin status · {n(home.errorSummary.otherOrigin)}</>}</p>
          <p>Highest minute · {n(home.errorSummary.peakCount)} on {home.errorSummary.peakUtc.slice(0,10)} at {home.errorSummary.peakUtc.slice(11,16)} UTC</p>
        </>}
        <p>Cloudflare{home.sampled?' sampled estimates':''} · {stale(home.ends)?'Refresh this older report.':'Includes automated requests.'}</p>
      </>:<p>No matching homepage report. Check Cloudflare access and reporting hosts.</p>}
    </section>
    <section><h3>Independent homepage check</h3>
      {response?<p><strong>HTTP {response.status}</strong> · {time(response.checkedAt)}</p>:<p>No separate check saved.</p>}
      <p>A single response cannot establish availability across a reporting period. Request counts do not measure lost customers.</p>
    </section>
    <section><h3>Loading speed across the site</h3>
      {speed?<><p><strong>{pct(speed.good,speed.total)}</strong> good · {n(speed.good)} / {n(speed.total)} LCP observations</p>
        <p>{span(speed)} · UTC</p>
        <p>{speed.sampled?'Sampled browser data. ':''}{speed.total<100?'Limited observations. ':''}This is a share of observations, separate from Google’s field assessment.</p></>:<p>No 28-day browser LCP sample available.</p>}
    </section>
  </div>;
}

function SiteCard({row,filter}:{row:Row;filter:Filter}){
  const {site,signals,items}=row;
  const show=filter==='all'||filter==='attention'?items:items.filter(i=>i.group===filter);
  const main=show[0];
  function item(task:Item) {
    const url=link(site,task.tab)+(signals.audit&&task.when===signals.audit.checkedAt?'&audit='+encodeURIComponent(signals.audit.id):'');
    const focus:ReviewFocus|undefined=task.group==='inbox'||task.tab==='blog'?undefined:task.group;
    return <div className="wpq-item" key={task.label}>
      <div><h3>{task.label}</h3><p>{task.why}</p>
        {task.when&&<small>{task.group==='availability'&&signals.home?.ends===task.when?'Period ended ':'Last observation '}{date(task.when)} UTC</small>}
        <p>{task.next}</p></div>
      <div className="wpq-actions">
        <a className="wx-btn" href={url}>{task.action}</a>
        {focus&&signals.agent&&<a className="wx-btn" href={link(site,'agent')+'&focus='+focus}>Prepare AI request</a>}
      </div>
    </div>;
  }
  return <article className="wx-card wpq-site" aria-label={site.domain}>
    <div className="wx-line">
      <div><h2>{site.name}</h2><span>{site.domain}</span></div>
      {main&&<span className="wx-tag">{categories[main.group]}</span>}
    </div>
    {main?item(main):<p>No current item under this filter. Evidence may be incomplete.</p>}
    {show.length>1&&<details><summary>{show.length-1} more {show.length===2?'item':'items'} for this website</summary>{show.slice(1).map(item)}</details>}
    <details open={filter==='availability'||filter==='speed'}>
      <summary>Traffic, response and speed evidence</summary>
      <Evidence signals={signals}/>
      <div className="wpq-actions">
        {signals.home?.errorSummary&&<a className="wx-btn" href={link(site,'insights')+'&days=7&focus=reliability'}>Review error times</a>}
        <a href={link(site,'insights')}>Open the full site report</a>
      </div>
    </details>
  </article>;
}

export default function Priorities({sites,back}:{sites:SiteRow[];back:()=>void}) {
  const [data,setData]=useState<PriorityView>(),[error,setError]=useState(''),[seq,reload]=useState(0);
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState<Filter>(()=>{
    const topic=new URLSearchParams(location.search).get('topic');
    return topic && Object.hasOwn(categories,topic)?topic as Filter:'attention';
  });
  function choose(key:Filter){
    const url=new URL(location.href);
    if(key==='attention')url.searchParams.delete('topic');
    else url.searchParams.set('topic',key);
    history.replaceState(history.state,'',url);
    setFilter(key);
  }
  useEffect(()=>{
    const stop=new AbortController();
    setError('');setData(undefined);
    call<PriorityView>('/api/portfolio?view=priorities',undefined,stop.signal).then(result=>{
      if(!stop.signal.aborted)setData(result);
    }).catch(e=>{if(!stop.signal.aborted)setError(errorMessage(e));});
    return ()=>stop.abort();
  },[seq]);
  const rows:Row[]=(data?.sites??[]).flatMap(signals=>{
    const site=sites.find(x=>x.id===signals.id&&x.domain===signals.domain&&x.enabled&&x.authorized&&x.state==='active');
    return site?[{site,signals,items:issues(signals)}]:[];
  });
  const match=(r:Row,f:Filter)=>f==='all'||r.items.some(i=>f==='attention'||i.group===f);
  const score=(r:Row)=>r.items.find(i=>filter==='attention'||filter==='all'||i.group===filter)?.rank??0;
  const found=rows.filter(row=>match(row,filter)&&(row.site.name+' '+row.site.domain).toLowerCase().includes(search.toLowerCase().trim()))
    .sort((a,b)=>score(b)-score(a)||a.site.domain.localeCompare(b.site.domain));
  return <div className="wx wx-stack wpq">
    <div className="wx-line"><button className="wx-btn" onClick={back}>All websites</button>
      <button className="wx-btn" disabled={!error&&!data} onClick={()=>reload(n=>n+1)}>Reload saved data</button></div>
    <div className="wx-pagehead"><h1>Site priorities</h1>
      <p>Compare leads, reliability, security and content across your verified websites.</p>
    </div>
    {error?<p className="wx-feedback error" role="alert">{error}</p>:!data?<p role="status">Reading saved site evidence…</p>:<>
      <div className="wpq-filters" role="group" aria-label="Filter by topic">
        {(Object.keys(categories) as Filter[]).map(key=><button key={key} aria-pressed={filter===key} onClick={()=>choose(key)}>
          {categories[key]} <strong>{rows.filter(r=>match(r,key)).length}</strong></button>)}
      </div>
      <div className="wx-line"><label className="wx-field wpq-search">Find website<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Name or domain"/></label>
        <span role="status">{found.length} of {rows.length} verified websites</span></div>
      <details className="wx-card wpq-method"><summary>How these priorities work</summary>
        <p>Each count is a website. Categories may overlap. Insecure form destinations, delivery issues and failed homepage checks come first. Homepage errors use the latest complete 7- or 28-day report, with the shorter period preferred on a tie. Compare dates before comparing rates.</p>
        <p>Loading speed separates single checks above 900 ms to headers or 250,000 bytes of HTML from field data. It highlights fewer than 75% good Largest Contentful Paint observations in a 28-day sample of at least 100. These thresholds guide review. They cannot establish a Google ranking or a Core Web Vitals pass.</p>
        <p>Reload reads stored reports. Preparing an AI request opens editable instructions. You decide whether to include historical totals and submit a paid request. No action here publishes or sends a notification.</p>
        <p>Last read · {time(data.asOf)}</p>
      </details>
      {!found.length&&<p className="wx-empty">No sites match. Check the name and filters or review the website connections.</p>}
      {found.map(row=><SiteCard key={row.site.id+'-'+filter} row={row} filter={filter}/>)}
    </>}
  </div>;
}
