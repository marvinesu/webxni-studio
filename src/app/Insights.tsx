import {ClarityHistory} from './ClarityImport';
import type {ClaritySnapshot} from '../shared/clarity';
import {PublicPosts} from './PublicPosts';
import type {WordPressCheck} from '../shared/public-posts';
import {CloudflareReport} from './CloudflareReport';
import type {CloudReport,RouteCheck} from '../shared/cloudflare';
import {Keywords} from './Keywords';
import {Impact} from './Impact';
import type {ImpactRow} from '../shared/impact';
import {Digests} from './Digests';
import type {DigestRow} from '../shared/digests';
import {BrowserReports} from './BrowserReports';
import {useEffect,useState} from 'react';
import type {SiteAudit,Finding} from '../shared/audits';
import type {WorkProps} from './Assistant';
import type {Job} from '../shared/tasks';
import {within,errorMessage,time,type Summary} from './live';

type Count=Record<string,number>;
type Channel={provider:string;property:string;days:number;starts:string;ends:string;syncTime:string;totals:Count;segments:Record<string,number|string>[]};
type WindowData={channels:Channel[];leads:Count;days:number};
type Readings=WindowData&{claritySnapshots?:ClaritySnapshot[];posts?:WordPressCheck|null;cloudflare?:CloudReport|null;checks?:RouteCheck[];imports:DigestRow[];baselines:ImpactRow[]};
const sourceNames:Record<string,string>={gsc:'Search Console',ga4:'Google Analytics 4',clarity:'Microsoft Clarity'};
const pretty=(field:string)=>field==='ctr'?'CTR':(field[0].toUpperCase()+field.slice(1)).replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ');
function show(key:string,n:number|string){
  if(typeof n==='string')return n;
  return key==='ctr'?n.toLocaleString(undefined,{style:'percent',maximumFractionDigits:2}):n.toLocaleString(undefined,{maximumFractionDigits:2});
}
function Totals({data}:{data:Count}){
  return <div className="wx-actions">{Object.entries(data).map(([key,n])=><span className="wx-tag" key={key}>{pretty(key)} · {show(key,n)}</span>)}</div>;
}
function PhoneReview({data:p}:{data:NonNullable<SiteAudit['page']['phoneLinks']>}){
  const flagged=p.placeholders+p.mismatches;
  return <details className="wx-inset wx-expand" open={flagged>0}>
    <summary>Phone links · {flagged?flagged+' to review':p.links?p.inspected+' inspected':'None detected in HTML'}</summary>
    <div className="wx-stack">
      <p>Studio looked at {p.inspected} of {p.links} telephone links in the original HTML.
        {' '}{p.compared} had a North American number in both the destination and a comparable label.
        Hidden controls may appear here. Scripts can change call tracking after the page loads.</p>
      <div className="wx-actions"><span className="wx-tag">Possible placeholders · {p.placeholders}</span>
        <span className="wx-tag">Different numbers · {p.mismatches}</span></div>
      {p.issues.map(i=><div className="wx-stack" key={i.position}>
        <strong>Phone link {i.position}{i.template&&' · Elementor document '+i.template}{i.widget&&' · Widget '+i.widget}</strong>
        {i.kind==='placeholder'?<p>The destination is empty or looks like an example number.</p>:
          <p>{i.source==='aria-label'?'Accessible label':'Link text'} ends in {i.labelEnding}. The link targets a different number
            {i.labelEnding===i.targetEnding?' with the same last four digits.':' ending in '+i.targetEnding+'.'}</p>}
      </div>)}
      {flagged>p.issues.length&&<p>Showing the first {p.issues.length} issues in source order.</p>}
      <p>Check desktop and mobile layouts. Confirm the intended number and any forwarding with the business before editing.
        Studio has not placed a call or verified who receives it.</p>
    </div>
  </details>;
}
function Observations({report}:{report:SiteAudit}){
  const p=report.page;
  return <section className="wx-card wx-stack"><div className="wx-line"><div><h3>{p.title||p.headline||p.url}</h3>
    <a href={p.url} target="_blank" rel="noreferrer">{p.url}</a></div><small>{time(p.checkedAt)}</small></div>
    <div className="wx-stats">
      <div><small>Response</small><strong>{p.status}</strong><small>{p.redirects} redirects</small></div>
      <div><small>Time to headers</small><strong>{p.responseMs} ms</strong><small>Worker fetch</small></div>
      <div><small>Text in HTML</small><strong>{p.words}</strong><small>{p.headings} main headings</small></div>
      <div><small>Images without alt</small><strong>{p.missingAlt} / {p.images}</strong><small>HTML sample</small></div>
    </div>
    {p.phoneLinks&&<PhoneReview key={report.id} data={p.phoneLinks}/>}
    <details className="wx-inset wx-expand"><summary>Inspect public HTML and crawl signals</summary>
      <div className="wx-stack">
        <p>These observations come from server responses. Search indexing, AI citations, rendered layout and real visitor performance need separate evidence.</p>
        <div className="wx-facts">{Object.entries({
          'Canonical':p.canonical||'Missing','Description':p.description||'Missing','Main heading':p.headline||'Missing',
          'Robots file':p.robots.status,'Noindex':p.noindex?'Yes':'No','Sitemap':p.sitemap?p.sitemap.locations+' entries · '+p.sitemap.url+(p.sitemap.declared===false&&p.sitemap.locations?' · Found at a standard path':''):'Unavailable',
          'HTML bytes':p.htmlBytes,'Internal links':p.internalLinks,'Structured types':p.structuredTypes.join(', ')||'No types detected',
          'Invalid JSON-LD':p.invalidStructured,'Unnamed controls in HTML':p.unlabeledControls+(p.hiddenUnlabeled?' · '+p.hiddenUnlabeled+' hidden on both screens':''),Language:p.language||'Not declared',
          'Links detected':[['Service',p.serviceLink],['Contact',p.contactLink],['Location',p.locationLink]].filter(x=>x[1]).map(x=>x[0]).join(', ')||'Unconfirmed',
        }).map(([name,v])=><div key={name}><small>{name}</small><strong>{v}</strong></div>)}</div>
        {p.protections&&<><strong>Browser protection settings</strong>
          <p>One HTTPS response and the form markup. This check does not submit forms or change policies.</p>
          <div className="wx-actions">{Object.entries({'Page uses HTTPS':p.protections.https,'Strict transport':p.protections.transport,
            'Content type protection':p.protections.noSniff,'Frame policy':p.protections.framePolicy,'Referrer policy':p.protections.referrerPolicy}).map(([k,v])=>
              <span key={k} className="wx-tag">{k} · {v?'Observed':'Not seen'}</span>)}<span className="wx-tag">HTTP form actions · {p.protections.insecureForms}</span></div></>}
        <strong>Robots policy for this page</strong>
        <div className="wx-actions">{Object.entries(p.robots.agents).map(([key,allowed])=><span className={'wx-tag '+(allowed?'good':'warn')} key={key}>
          {key} · {allowed?'Allowed':'Blocked'}</span>)}</div>
        {!!p.linkSample.length&&<strong>Internal link sample</strong>}
        {p.linkSample.map((x,i)=><div key={i} className="wx-line"><span>{x.path} · {x.heading}</span><span className="wx-tag">{x.status||'Unknown'}</span></div>)}
      </div>
    </details>
  </section>;
}
export function Insights({site,directory,edit,owner,go,view,auditId}:WorkProps&{auditId?:string}){
  const [days,setDays]=useState<number>(()=>{
    const q=new URLSearchParams(location.search);
    return q.get('site')===site.id&&q.get('days')==='7'?7:28;
  }),[hours,setHours]=useState(3);
  const [report,setReport]=useState<SiteAudit|null>();
  const [snapshot,setMetrics]=useState<Readings>(),[config,setConfig]=useState<Summary>();
  const metrics=snapshot?.days===days?snapshot:undefined;
  const [target,setTarget]=useState('');
  const [path,setPath]=useState('/'),[title,setTitle]=useState('');
  const [status,setStatus]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [seq,bump]=useState(0);
  useEffect(()=>{
    let mounted=true;

    void within<Readings>(site,'measurements?days='+days).then(x=>{if(mounted)setMetrics(x);}).catch(e=>{if(mounted)setError(errorMessage(e));});
    if(owner)void within<Summary>(site,'connections').then(x=>{if(mounted)setConfig(x);}).catch(e=>{if(mounted)setError(errorMessage(e));});
    return ()=>{mounted=false;};
  },[days,owner,seq,site.id]);
  useEffect(()=>{
    let mounted=true;
    within<{audit:SiteAudit|null}>(site,'audit'+(auditId?'?id='+encodeURIComponent(auditId):'')).then(x=>{
      if(mounted){setReport(x.audit);if(x.audit)setPath(new URL(x.audit.page.url).pathname);}
    }).catch(e=>{if(mounted)setError(errorMessage(e));});
    return ()=>{mounted=false;};
  },[site.id,auditId]);
  async function run(action:()=>Promise<void>){
    setBusy(true);setError('');setStatus('');
    try{await action();}catch(e){setError(errorMessage(e));}
    finally{setBusy(false);bump(n=>n+1);}
  }
  async function task(payload:object){
    const job=await within<Job>(site,'agent',{action:'run',task:payload});
    if(job.error)throw new Error(job.error);
    const result=job.result;
    if(result?.doc)return view(result.doc,result.revision);
    if(result?.auditId&&job.kind==='audit'){
      const {audit}=await within<{audit:SiteAudit}>(site,'audit?id='+result.auditId);setReport(audit);
      go('insights',{audit:audit.id});
    }
    setStatus(result?.summary||'Task recorded. Check run history in Assistant.');
  }
  function finding(f:Finding){
    const doc=directory.documents.find(x=>x.path===new URL(f.url).pathname);
    const draft=doc&&f.value&&f.field&&(doc.adapter==='astro'||f.field==='title');
    return <article className="wx-card wx-stack" key={f.code}>
      <div className="wx-line"><div className="wx-actions"><span className={'wx-tag '+(f.priority==='high'?'bad':f.priority==='medium'?'warn':'')}>{f.priority}</span>
        <small>{f.area} · {f.source}</small></div>{f.reference&&<a href={f.reference} target="_blank" rel="noreferrer">Google guidance</a>}</div>
      <h3>{f.title}</h3><p>{f.change}</p>
      <div className="wx-inset"><strong>Evidence</strong><p>{f.evidence}</p><a href={f.url} target="_blank" rel="noreferrer">{f.url}</a></div>
      <p>Measure <strong>{f.metric}</strong></p>
      {edit&&<div className="wx-actions">
        {draft&&<button className="wx-btn primary" onClick={()=>run(()=>task({kind:'suggest',code:f.code,auditId:report!.id,doc:doc.id,parent:doc.head}))}>Prepare a draft</button>}
        {doc?<button className="wx-btn" onClick={()=>view(doc.id)}>Open page</button>:directory.adapter&&<button className="wx-btn" onClick={()=>go('discovery')}>Review import</button>}
        {owner&&<button className="wx-btn" onClick={()=>{setTarget(new URL(f.url).pathname);setTitle((f.title+' · '+new URL(f.url).pathname).slice(0,140));document.getElementById('wx-track')?.scrollIntoView();}}>Measure impact</button>}
      </div>}
    </article>;
  }
  return <div className="wx wx-stack">
    <div className="wx-line"><div><h2>SEO & insights</h2><p>Check a page, evaluate the evidence and follow up on changes.</p></div>
      <div className="wx-actions"><button className="wx-btn" onClick={()=>go('agent')}>Run history</button>
        {owner&&<button className="wx-btn" onClick={()=>go('connections')}>Connect data</button>}</div></div>
    <div role="status" className={'wx-feedback '+(error?'error':'')}>{busy?'Working…':error||status}</div>
    <fieldset disabled={busy} className="wx-stack">
      <section className="wx-card wx-stack"><div className="wx-line"><h3>Site metrics</h3>
        <div className="wx-actions"><select aria-label="Reporting period" value={days} onChange={e=>setDays(+e.target.value)}>
          {[7,28,90].map(n=><option key={n} value={n}>{n} days</option>)}</select></div></div>
        {!!metrics&&<div className="wx-row"><div className="wx-grow"><strong>Studio leads</strong><small>Last {days} days · excluding spam</small></div>
          <Totals data={metrics.leads}/></div>}
        {Object.entries(sourceNames).map(([k,name])=>{
          const item=metrics?.channels.find(x=>x.provider===k);
          const conn=config?.connections.find(x=>x.provider===k&&x.state!=='disconnected');
          return <div className="wx-stack" key={k}>
            <div className="wx-row"><div className="wx-grow"><strong>{name}</strong>
              {item?<small>{item.property} · {item.starts} to {item.ends} · Synced {time(item.syncTime)}</small>:
                <small>{!metrics?'Loading…':conn?'No snapshot for this period':owner&&!config?'Checking connection…':owner?'Connection required':'No data for this period'}</small>}
              {conn?.lastError&&<p className="wx-error">{conn.lastError}</p>}</div>
              {conn&&owner&&<div className="wx-actions">
                {k==='clarity'&&<select aria-label="Clarity export period" value={hours} onChange={e=>setHours(+e.target.value)}>
                  {[1,2,3].map(n=><option key={n} value={n}>{n*24} hours</option>)}</select>}
                <button className="wx-btn" onClick={()=>run(async()=>{await within(site,'measurements',{action:'sync',provider:k,days:k==='clarity'?hours:days});setStatus(name+' updated.');})}>Sync {name}</button>
              </div>}
            </div>
            {item&&<><Totals data={item.totals}/>
              {item.segments.length?<details className="wx-inset"><summary>{item.segments.length} segments</summary>
                {k==='clarity'&&<p>Clarity uses a separate {item.days*24}-hour window. Sessions may appear on several pages.</p>}
                <div className="wx-scroll">{item.segments.map((seg,i)=><div className="wx-line" key={i}>
                  {Object.entries(seg).map(([key,v])=><small key={key}>{pretty(key)} <strong>{show(key,v)}</strong></small>)}</div>)}
                </div></details>:<p>No rows returned for this property.</p>}</>}
          </div>;
        })}
      </section>
      {metrics&&site.authorized===1&&site.platform==='wordpress'&&<PublicPosts key={site.id} {...{site,go,edit}}
        data={metrics.posts} checks={metrics.checks??[]} reload={()=>bump(n=>n+1)}
        inspect={p=>{setPath(p);document.getElementById('wx-audit-path')?.focus();}}/>}
      <Keywords {...{site,owner,edit,directory,view,days}}/>
      {metrics&&<CloudflareReport openWeek={()=>setDays(7)} data={metrics.cloudflare} checks={metrics.checks??[]} edit={edit} owner={owner} days={days}
        connection={config?.connections.find(x=>x.provider==='cloudflare'&&x.state!=='disconnected')}
        setup={()=>location.assign('/?setup=cloudflare&site='+encodeURIComponent(site.id))}
        refresh={()=>run(async()=>{await within(site,'measurements',{action:'sync',provider:'cloudflare',days});setStatus('Cloudflare report updated.');})}
        inspect={p=>{setPath(p);document.getElementById('wx-audit-path')?.focus();}}
        verify={p=>run(async()=>{const response=await within<RouteCheck>(site,'measurements',{action:'check-route',path:p});
          setStatus('Public check · '+p+' · HTTP '+response.status);})}/>}
      {metrics&&<ClarityHistory reports={metrics.claritySnapshots??[]} remove={config?.platform?key=>run(async()=>{
        await within(site,'clarity-snapshots',{action:'remove',id:key,confirmDomain:site.domain});setStatus('Clarity snapshot removed.');bump(n=>n+1);
      }):undefined}/>}
      {metrics&&<Digests site={site} owner={owner} rows={metrics.imports??[]} refresh={()=>bump(n=>n+1)}/>}
      <div className="wx-card wx-stack">
        <h3>Page audit</h3>
        {edit&&site.authorized?<form className="wx-filters" onSubmit={e=>{e.preventDefault();void run(()=>task({kind:'audit',path}));}}>
          <input id="wx-audit-path" required aria-label="Path to audit" value={path} list="wx-audit-paths" pattern="/.*" onChange={e=>setPath(e.target.value)}/>
          <datalist id="wx-audit-paths">{directory.documents.map(d=><option key={d.id} value={d.path}/>)}</datalist>
          <button className="wx-btn primary">Run audit</button></form>:edit?<p>Verify the domain in Settings before auditing.</p>:null}
        {report===null&&<p>No audit recorded for this selection.</p>}
      </div>
      <BrowserReports site={site} owner={owner} report={report}/>
      {report&&<><Observations report={report}/>
        <h2>Recommendations ({report.findings.length})</h2>{report.findings.map(finding)}</>}
      <section id="wx-track" className="wx-card wx-stack">
        <h3>Impact tracking</h3>
        <p>Compare equal periods before and after a change. Studio skips the change date and waits four more days for reporting. Linked Google properties are read at follow-up. Clarity’s short windows stay separate.</p>
        {owner&&<form className="wx-filters" onSubmit={e=>{e.preventDefault();void run(async()=>{
          await within(site,'measurements',{action:'baseline',title,days,path:target||undefined});setTitle('');setTarget('');setStatus('Baseline saved.');
        });}}><input required aria-label="Change to measure" minLength={2} maxLength={140} value={title} placeholder="Name the change" onChange={e=>setTitle(e.target.value)}/>
          <select aria-label="Comparison scope" value={target} onChange={e=>setTarget(e.target.value)}>
            <option value="">Entire website</option>
            {[...new Set(['/',...directory.documents.map(d=>d.path),...(target?[target]:[])])].map(x=><option value={x} key={x}>Page · {x}</option>)}
          </select>
          <button className="wx-btn">Start {days}-day comparison</button></form>}
        <small>Google uses each report’s timezone. Page comparisons use signed leads with an exact path. An audit in each period provides public HTML evidence. Seasonality and advertising can also affect results.</small>
        {metrics?.baselines.map(r=><Impact key={r.id} row={r} owner={owner} open={audit=>go('insights',{audit})}
          change={action=>void run(async()=>{await within(site,'measurements',{action,id:r.id});setStatus(action==='retry'?'Queued for the next check.':'Comparison stopped.');})}/>)}
      </section>
    </fieldset>
  </div>;
}
