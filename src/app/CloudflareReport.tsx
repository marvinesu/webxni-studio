import {HostingReview} from './HostingReview';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {vitalCounts,vitalNames,type CloudReport,type RouteCheck,type RouteActivity} from '../shared/cloudflare';
import {time,type Connection} from './live';
const show=(value?:number)=>value===undefined?'—':value.toLocaleString(undefined,{maximumFractionDigits:0});
const percent=(n:number,d:number)=>d?new Intl.NumberFormat(undefined,{style:'percent',maximumFractionDigits:1}).format(n/d):'—';
const dateLabel=(v:string)=>new Date(v+'T00:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',timeZone:'UTC'});
const difference=(a:RouteActivity)=>a.notFound+a.serverErrors;

function Daily({data}:{data:CloudReport}){
  const [day,setDay]=useState(data.ends);
  const bars=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const box=bars.current,target=box?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    if(!box||!target)return;
    const start=target.offsetLeft,end=start+target.offsetWidth;
    if(start<box.scrollLeft)box.scrollLeft=start;
    else if(end>box.scrollLeft+box.clientWidth)box.scrollLeft=end-box.clientWidth;
  },[day,data.ends]);
  const entry=data.daily.find(d=>d.date===day);
  const max=Math.max(1,...data.daily.map(d=>d.edge?.requests??0));
  return <div className="wx-traffic">
    <div className="wx-line"><strong>Daily requests</strong><small>Choose a day · UTC</small></div>
    <div className="wx-series" ref={bars} role="group" aria-label="Requests by day" onKeyDown={e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      const current=e.target;
      if(!(current instanceof HTMLButtonElement))return;
      const next=e.key==='Home'?e.currentTarget.firstElementChild:e.key==='End'?e.currentTarget.lastElementChild:
        e.key==='ArrowLeft'?current.previousElementSibling:current.nextElementSibling;
      e.preventDefault();
      if(next instanceof HTMLButtonElement)next.focus();
    }}>
      {Array.from({length:data.days},(_,i)=>{
        const date=new Date(Date.parse(data.starts+'T00:00:00Z')+86400000*i).toISOString().slice(0,10);
        const value=data.daily.find(d=>d.date===date)?.edge?.requests;
        const detail=date+' · '+(value===undefined?'No estimate':show(value)+' requests');
        return <button type="button" key={date} aria-label={detail} title={detail} data-label={date.slice(-2)} aria-pressed={day===date} tabIndex={day===date?0:-1}
          onClick={()=>setDay(date)} onFocus={()=>setDay(date)} data-missing={value===undefined}>
          <span style={{height:Math.max(3,(value??0)/max*100)+'%'}}/></button>;
      })}
    </div>
    <small>{dateLabel(data.starts)} – {dateLabel(data.ends)} · Scroll or use the arrow keys to explore</small>
    <div className="wx-actions" role="status"><strong>{dateLabel(day)}</strong>
      {entry?.edge?<small>{show(entry.edge.requests)} requests · {show(entry.edge.visits)} visits · {show(entry.edge.notFound)} returned 404 · {show(entry.edge.serverErrors)} returned 5xx</small>:<small>No edge sample</small>}
      {entry?.pageLoads!==undefined&&<small>{show(entry.pageLoads)} browser page loads</small>}
    </div>
  </div>;
}
function BrowserData({data}:{data:CloudReport}){
  const v=data.vitals;
  return <div className="wx-stack">
    <div className="wx-line"><strong>Browser observations</strong><span className="wx-tag">{data.browser==='unavailable'?'Unavailable':
      data.browser==='empty'?'No observations':data.browserSampled?'Sampled':'Reported'}</span></div>
    {data.browser==='unavailable'?<p>Cloudflare did not return browser data. Check Account Analytics Read access.</p>:
      data.browser==='empty'?<p>No matching browser events for these dates and hosts. Check the site’s existing Web Analytics configuration.</p>:
      <p>{show(data.pageLoads)} estimated page loads from browser beacons. Coverage depends on tracking consent, blocked scripts and sampling.</p>}
    {v&&<><div className="wx-vitals">
      {(Object.keys(vitalNames) as (keyof typeof vitalNames)[]).map(key=>{
        const {good,middle,poor,total}=vitalCounts(v,key);
        return <div key={key}>
          <small>{vitalNames[key]}</small><strong>{total?percent(good,total)+' good':'No sample'}</strong>
          {total>0&&<>
            <div className="wx-buckets" aria-hidden="true"><i style={{width:good/total*100+'%'}}/><i style={{width:middle/total*100+'%'}}/><i style={{width:poor/total*100+'%'}}/></div>
            <small>{show(good)} good · {show(middle)} need work · {show(poor)} poor</small>
          </>}
        </div>;
      })}
    </div>
    <small>Estimated events in Cloudflare’s performance categories. Each metric has its own sample. Small samples can vary widely. Compare each metric with a later period and with the controlled browser checks below.</small></>}
  </div>;
}
type Props={openWeek:()=>void;data?:CloudReport|null;connection?:Connection;checks:RouteCheck[];edit:boolean;owner:boolean;days:number;
  refresh:()=>void;setup:()=>void;verify:(path:string)=>void;inspect:(path:string)=>void};
export function CloudflareReport({openWeek,data,connection,checks,edit,owner,days,refresh,setup,verify,inspect}:Props){
  const [search,setSearch]=useState(''),[issues,setIssues]=useState(false);
  const focus=new URLSearchParams(location.search).get('focus')==='reliability'&&days===7;
  const checkedFocus=useRef(false);
  useEffect(()=>{
    if(!focus||checkedFocus.current)return;
    const target=document.getElementById('homepage-errors')??document.getElementById('cloudflare-report');
    if(!target)return;
    checkedFocus.current=true;
    (target.querySelector<HTMLElement>('summary')??target).focus({preventScroll:true});
    target.scrollIntoView({block:'start'});
  },[focus,data]);
  if(!data&&!owner)return null;
  const routes=data?.routes;
  const available=routes?.pages??[];
  const checked=(path:string)=>checks.find(r=>r.path===path);
  const errors=checks.filter(row=>row.status>=400);
  const rows=available.filter(r=>r.path.includes(search.toLowerCase().trim())&&(!issues||difference(r)||(checked(r.path)?.status??0)>=400));
  return <section className="wx-card wx-stack wx-edge" id="cloudflare-report" tabIndex={-1} aria-label="Cloudflare Analytics">
    <div className="wx-line"><div><h3>Cloudflare Analytics</h3>
      {data&&<small>{data.starts} to {data.ends} · UTC · {data.origin==='operator'?'Imported':'Synced'} {time(data.capturedAt)} local</small>}</div>
      {owner&&(connection?days!==90&&<button className="wx-btn" onClick={refresh}>Sync Cloudflare</button>:
        <button className="wx-btn" onClick={setup}>Connect for future reports</button>)}
    </div>
    {connection?.lastError&&<span className="wx-error">{connection.lastError}</span>}
    {days===28&&data&&<div><button className="wx-btn" onClick={openWeek}>Open seven-day report</button></div>}
    {days===7&&data&&<HostingReview key={data.checksum} data={data} expanded={focus}/>}
    {days===7&&data&&routes?.pages.find(p=>p.path==='/')?.serverErrors===0&&<p>No homepage 5xx responses in this seven-day sample.</p>}
    {days===7&&data&&!routes?.pages.some(p=>p.path==='/')&&<p>No matching seven-day homepage sample.</p>}
    {days===90?<p>Choose 7 or 28 days for Cloudflare. The available request history is limited.</p>:
      !data?<p>No Cloudflare report for these dates. An owner can verify a read-only token.</p>:
      <>
        <div className="wx-line"><small>{data.hosts.join(' · ')}</small>
          <span className="wx-tag">{data.edgeSampled?'Sampled requests':'Edge requests'}</span></div>
        <div className="wx-stats">
          <div><small>Requests</small><strong>{show(data.edge?.requests)}</strong></div>
          <div><small>Visits</small><strong>{show(data.edge?.visits)}</strong></div>
          <div><small>404 responses</small><strong>{show(data.edge?.notFound)}</strong></div>
          <div><small>5xx responses</small><strong>{show(data.edge?.serverErrors)}</strong></div>
        </div>
        <small>Edge estimates include automated traffic and asset requests. A request can be for a URL that never existed. Visits use Cloudflare’s definition. Keep them separate from Google users and Studio leads.</small>
        {data.edge&&<Daily key={data.checksum} data={data}/>}
        <BrowserData data={data}/>

        {errors.length>0&&<div className="wx-note wx-stack">
          <strong>{errors.length} public {errors.length===1?'path needs':'paths need'} review</strong>
          <p>Verify whether each URL should exist. Restore missing content, fix broken links or remove retired URLs from the sitemap. Redirect only to a genuine replacement. Recheck the HTTP response and monitor errors on the same path.</p>
          {errors.map(x=><div key={x.path} className="wx-line"><div className="wx-grow"><strong>{x.path}</strong>
            <small>HTTP {x.status} · {time(x.checkedAt)}</small></div>
            {edit&&<button className="wx-btn" onClick={()=>verify(x.path)}>Check again</button>}</div>)}
        </div>}
        {routes?<details className="wx-inset wx-expand"><summary>Public page activity · {available.length} of {routes.checked} paths observed</summary>
          <p>These are separate Cloudflare estimates for previously discovered addresses. A missing row means there was no matching sample. “Public check” is an independent HTTPS response at the displayed time.</p>
          <div className="wx-filters">
            <input type="search" placeholder="Find a public path" aria-label="Find a public path" value={search} onChange={e=>setSearch(e.target.value)}/>
            <label className="wx-tick"><input type="checkbox" checked={issues} onChange={e=>setIssues(e.target.checked)}/>404 or server errors</label>
          </div>
          {!rows.length&&<p>No observed paths match this filter.</p>}
          <div className="wx-paths">{rows.map(r=>{
            const test=checked(r.path);
            return <div className="wx-row" key={r.path}><div className="wx-grow">
              <strong>{r.path}</strong>
              <small>{show(r.visits)} visits · {show(r.requests)} requests · {show(r.ok)} successful</small>
              {!!difference(r)&&<small>{show(r.notFound)} returned 404 · {show(r.serverErrors)} returned 5xx</small>}
              {test&&<small>Public check · HTTP {test.status} · {time(test.checkedAt)}</small>}
            </div>
            {edit&&<div className="wx-actions">
              <button className="wx-btn" onClick={()=>verify(r.path)}>Check URL</button>
              <button className="wx-btn" onClick={()=>inspect(r.path)}>Review path</button>
            </div>}</div>;
          })}</div>
        </details>:<small>Cloudflare did not return a report for known paths.</small>}
      </>}
  </section>;
}
