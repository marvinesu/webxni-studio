import {useState} from 'react';
import {digestSet,propertyOf,periodOf,type DigestRow,type ProviderDigest} from '../shared/digests';
import {time,errorMessage,within,type SiteRow} from './live';

const date=(value:string)=>new Date(value+'-01T00:00:00Z').toLocaleString('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const metric=(v:ProviderDigest)=>v.kind==='search-console-month'?v.clicks+' web clicks':v.kind==='ga4-period'?v.activeUsers+' active users':v.sessions+' sessions';
const period=(v:ProviderDigest)=>v.kind==='search-console-month'?date(v.month):v.start+' – '+v.end;
function Detail({v,mapping}:{v:ProviderDigest;mapping?:DigestRow['mapping']}){
  if(v.kind==='ga4-period')return <div className="wx-stack">
    <div className="wx-facts">{([
      ['activeUsers','Active users'],['newUsers','New users'],['engagementSeconds','Avg. engagement time'],['events','Events']
    ] as const).map(([k,label])=>{
      const delta=v.changePercent[k];
      return <div key={k}><small>{label}</small><strong>{v[k].toLocaleString()}{k==='engagementSeconds'?'s':''}</strong>
        <small>{delta===null?'No comparison':(delta>0?'+':'')+delta+'%'}</small></div>;
    })}</div>
    <p>Changes use the comparison in Google’s 28-day report. Events include actions such as page views.</p>
    {!!v.topPages.length&&<div className="wx-stack">
      <strong>Top pages and screens</strong>
      {v.topPages.map((p,i)=><div className="wx-inset wx-stack" key={i}>
        <strong>{p.title}</strong>
        <span>{p.views.toLocaleString()} views · {p.activeUsers.toLocaleString()} active users · {p.bounceRate}% bounce rate</span>
      </div>)}
    </div>}
    <small>Received {v.received} · {v.property} · {mapping==='google-notice'?'Domain matched by Google account notice':
      mapping==='owner-confirmed'?'Owner confirmed the historical domain. Live stream unverified at import.':
      mapping==='verified-stream'?'Stream checked on import':'Mapping unavailable'}</small>
  </div>;
  const values=v.kind==='search-console-month'?{
    'Web clicks':v.clicks,'Web impressions':v.impressions,'Est. new pages with impressions':v.firstPages,
    'Desktop clicks':v.desktop,'Mobile clicks':v.mobile,'Tablet clicks':v.tablet
  }:{'Sessions':v.sessions,'Sessions with JS errors':v.errors+'%','Dead clicks':v.deadClicks+'%',
    'Rage clicks':v.rageClicks+'%','Quick backs':v.quickBacks+'%','Pages per session':v.pagesPerSession,'Scroll depth':v.scrollDepth+'%'};
  return <div className="wx-stack">
    <div className="wx-facts">{Object.entries(values).map(([k,n])=><div key={k}><small>{k}</small><strong>{n}</strong></div>)}</div>
    {v.kind==='search-console-month'&&!!v.topPages.length&&<div>
      <strong>Top pages by web clicks</strong>
      {v.topPages.map(p=><div className="wx-line" key={p.path}><span>{p.path}</span><strong>{p.clicks}</strong></div>)}</div>}
    <small>Received {v.received} · {propertyOf(v)}</small>
  </div>;
}
function SearchTrend({rows}:{rows:DigestRow[]}){
  const searches=rows.map(x=>x.payload).filter(x=>x.kind==='search-console-month');
  if(searches.length<2||new Set(searches.map(x=>x.property)).size!==1)return null;
  const values=searches.slice(0,12).reverse(),max=Math.max(1,...values.map(x=>x.clicks));
  const first=values[0];
  const entries=[];
  const cursor=new Date(first.month+'-01T00:00:00Z');
  while(cursor.toISOString().slice(0,7)<=values[values.length-1].month&&entries.length<12){
    const month=cursor.toISOString().slice(0,7);
    entries.push({month,data:values.find(x=>x.month===month)});
    cursor.setUTCMonth(cursor.getUTCMonth()+1);
  }
  if(entries.at(-1)?.month!==values.at(-1)?.month)return null;
  return <div className="wx-spark">
    <strong>Search Console · web clicks</strong>
    {entries.map(({month,data})=><div key={month}><span>{date(month)}</span>
      {data?<><div className="wx-spark-bar" aria-hidden="true"><span style={{width:data.clicks/max*100+'%'}}/></div><b>{data.clicks.toLocaleString()}</b></>:
        <small>No report</small>}</div>)}
  </div>;
}
function AnalyticsTrend({rows}:{rows:DigestRow[]}){
  const reports=rows.map(r=>r.payload).filter(x=>x.kind==='ga4-period');
  if(reports.length<2||new Set(reports.map(x=>x.property)).size!==1)return null;
  const samples=reports.slice(0,12).reverse(),max=Math.max(1,...samples.map(x=>x.activeUsers));
  return <div className="wx-spark wx-ga-history">
    <strong>GA4 · active users by report</strong>
    <small>Each date ends a 28-day period. Only imported reports are shown.</small>
    {samples.map(v=><div key={v.start}><time dateTime={v.end}>{v.end}</time>
      <div className="wx-spark-bar" aria-hidden="true"><span style={{width:v.activeUsers/max*100+'%'}}/></div>
      <b>{v.activeUsers.toLocaleString()}</b></div>)}
  </div>;
}
export function Digests({rows,owner,site,refresh}:{rows:DigestRow[];owner:boolean;site:SiteRow;refresh:()=>void}){
  const [entries,setEntries]=useState<ProviderDigest[]>([]);
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  async function read(file:File){
    setError('');setMessage('');setEntries([]);
    try{
      if(file.size>64000)throw Error('Choose a JSON file smaller than 64 KB.');
      const parsed=digestSet.safeParse(JSON.parse(await file.text()));
      if(!parsed.success)throw Error('Check the dates, device totals and format. Use a Studio report file.');
      setEntries(parsed.data);
    }catch(e){setError(errorMessage(e));}
  }
  async function update(remove?:DigestRow){
    if(busy||remove&&!confirm('Remove '+period(remove.payload)+' from the history of '+site.domain+'?'))return;
    setBusy(true);setError('');setMessage('');
    try{
      const result=await within<{imported:number;duplicates:number}>(site,'digests',{confirmDomain:site.domain,...remove?
        {action:'remove',id:remove.id}:{action:'import',entries}});
      setMessage(remove?'Report removed.':result.imported+' added · '+result.duplicates+' already on file.');
      setEntries([]);refresh();
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  if(!rows.length&&(!owner||!site.authorized))return null;
  return <section className="wx-card wx-stack wx-digests">
    {!!rows.length&&<>
      <div className="wx-line"><h3>Historical reports</h3><span className="wx-tag">Imported · {rows.length}</span></div>
      <p>These provider summaries cover individual periods. They preserve rounded counts and are excluded from live reporting and impact baselines.</p>
      <SearchTrend rows={rows}/><AnalyticsTrend rows={rows}/>
      {rows.map(r=><details className="wx-inset wx-expand" key={r.id}>
        <summary>{r.payload.kind==='search-console-month'?'Search Console':r.payload.kind==='ga4-period'?'GA4':'Microsoft Clarity'} · {period(r.payload)} · {metric(r.payload)}</summary>
        <Detail v={r.payload} mapping={r.mapping}/>
        <div className="wx-line"><small>Imported {time(r.importedAt)}</small>
          {owner&&<button className="wx-btn" disabled={busy} onClick={()=>void update(r)}>Remove report</button>}</div>
      </details>)}
    </>}
    {!!owner&&!!site.authorized&&<details className="wx-expand">
      <summary>Import historical reports</summary>
      <div className="wx-stack">
        <p>Use a Studio JSON file containing monthly Search Console summaries, 28-day GA4 reports or weekly Clarity digests. Confirm the property and dates before saving. GA4 and Clarity file imports require an exact verified connection.</p>
        <label className="wx-field">Report file<input type="file" accept=".json,application/json" onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';if(file)void read(file);
        }}/></label>
        {entries.map((v,i)=><div className="wx-line" key={i}><span>{propertyOf(v)} · {periodOf(v)}</span><strong>{metric(v)}</strong></div>)}
        {entries.length>0&&<button className="wx-btn primary" disabled={busy} onClick={()=>void update()}>Import for {site.domain}</button>}
      </div>
    </details>}
    {!!(error||message)&&<p role="status" className={'wx-feedback '+(error?'error':'')}>{error||message}</p>}
  </section>;
}
