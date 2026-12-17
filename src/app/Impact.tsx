import type {ImpactRow,MetricTotals,Period} from '../shared/impact';
import {time} from './live';
const source:Record<string,string>={gsc:'Search Console',ga4:'Google Analytics 4',clarity:'Microsoft Clarity'};
function range(p:Period|undefined){
  return p?p.starts+' – '+p.ends:'Original report';
}
function amount(field:string,n:number|undefined,change=false){
  if(n===undefined||!Number.isFinite(n))return '—';
  const sign=change&&n>0?'+':'';
  return sign+(field==='ctr'?n*100:n).toLocaleString(undefined,{maximumFractionDigits:2})+(field==='ctr'?change?' pp':'%':'');
}
function Metrics({a,b}:{a:MetricTotals;b?:MetricTotals}){
  const names=[...new Set([...Object.keys(a),...Object.keys(b??{})])];
  if(!names.length)return null;
  return <div className="wx-deltas">
    <div><span>Metric</span><span>Before</span><span>After</span><span>Change</span></div>
    {names.map(k=><div key={k}><span>{k==='ctr'?'CTR':(k[0].toUpperCase()+k.slice(1)).replace(/([a-z])([A-Z])/g,'$1 $2')}</span>
      <span>{amount(k,a[k])}</span><span>{amount(k,b?.[k])}</span>
      <strong>{amount(k,b?.[k]!==undefined&&a[k]!==undefined?b[k]-a[k]:undefined,true)}</strong></div>)}
  </div>;
}
export function Impact({row,owner,change,open}:{row:ImpactRow;owner:boolean;change:(action:'stop'|'retry')=>void;open:(id:string)=>void}){
  const {before,after}=row;
  const status=row.measuredAt?'Measured '+time(row.measuredAt):row.stoppedAt?'Stopped':row.message?'Partial data':'Due '+row.dueOn;
  return <details className="wx-inset wx-expand"><summary>{row.title} · {status}</summary>
    <div className="wx-stack">
      <div className="wx-line"><strong>{before.path?'Page · '+before.path:'Entire website'} · {before.days} days</strong>
        <small>Started {time(row.createdAt)}</small></div>
      {row.revision&&<small>Published revision · {row.revision}</small>}
      <div className="wx-cols"><div><small>Before</small><p>{range(before.window)}</p></div>
        <div><small>After</small><p>{after?.window||before.planned?range(after?.window??before.planned):row.measuredAt?'Original report':row.stoppedAt?'Stopped':'Follow-up due '+row.dueOn}</p></div></div>
      {row.message&&<div className="wx-note">{row.message}</div>}
      <section><strong>Studio leads</strong><Metrics a={before.leads} b={after?.leads}/>
        <small>UTC received date · spam excluded. {before.path?'Only signed events attributed to this path.':'Calls and forms count signed events.'}</small></section>
      {before.channels.map(item=>{
        const next=after?.channels.find(y=>y.provider===item.provider&&y.property===item.property);
        return <section key={item.provider}>
          <strong>{source[item.provider]} · {item.property}</strong>
          {before.window?<p>{item.notice||next?.notice||(!item.syncTime?'Read-only reports will be requested on the follow-up date.':'Fetched '+time(item.syncTime))}</p>:
            <p>{range(item)} · {next?range(next):'Pending'}</p>}
          <Metrics a={item.totals} b={next?.totals}/>
          {item.provider==='gsc'&&<small>CTR changes use percentage points. Lower average positions are closer to the top.</small>}
        </section>;
      })}
      {(before.cloudflare||after?.cloudflare)&&<section>
        <strong>Cloudflare · matching dated reports</strong>
        <small>{(before.cloudflare||after!.cloudflare!).hosts.join(' · ')}</small>
        <Metrics a={before.cloudflare?.totals??{}} b={after?.cloudflare?.totals}/>
        <small>Only saved estimates for these exact hosts, dates and scope are shown. A dash means no matching data. Enable a daily Cloudflare refresh for the same period length to collect follow-up data.</small>
      </section>}
      {(before.audit||after?.audit)&&<section>
        <strong>Public HTML · {before.path||'Homepage'}</strong>
        <Metrics a={before.audit?.totals??{}} b={after?.audit?.totals}/>
        <div className="wx-actions">{[before,after].map((window,i)=>window?.audit?
          <button key={i} className="wx-btn" onClick={()=>open(window.audit!.id)}>{i?'After':'Before'} · {time(window.audit.checkedAt)}</button>:
          <small key={i}>No {i?'follow-up':'prior'} audit in this window</small>)}</div>
      </section>}
      {owner&&!row.measuredAt&&!row.stoppedAt&&<div className="wx-actions">
        {row.message&&<button className="wx-btn" onClick={()=>change('retry')}>Retry follow-up</button>}
        <button className="wx-btn" onClick={()=>{if(confirm('Stop this comparison and keep the existing evidence?'))change('stop');}}>Stop comparison</button>
      </div>}
    </div>
  </details>;
}
