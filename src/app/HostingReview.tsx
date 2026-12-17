import {useState} from 'react';
import type {CloudReport} from '../shared/cloudflare';
import {errorCsv,logAdvice,type ErrorWindows} from '../shared/home-errors';
import {time} from './live';
import './hosting-review.css';

const number=(n:number)=>n.toLocaleString('en-US');
export const minuteUtc=(utc:string)=>utc.slice(0,10)+' · '+utc.slice(11,16)+' UTC';

function download(detail:ErrorWindows){
  const blob=new Blob([errorCsv(detail)],{type:'text/csv;charset=utf-8'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  link.download=detail.hosts[0]+'-homepage-'+detail.ends+'.csv';
  document.body.appendChild(link);
  link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}

function ErrorLog({data}:{data:ErrorWindows}){
  const [filter,setFilter]=useState('');
  const [code,setCode]=useState('');
  const [limit,setLimit]=useState(6);
  const dates=Array.from({length:7},(_,i)=>new Date(Date.parse(data.starts)+86400000*i).toISOString().slice(0,10));
  const values=Array.from(new Set(data.minutes.map(m=>m.status))).sort();
  const byStatus=data.minutes.filter(m=>!code||String(m.status)===code);
  const daily=dates.map(day=>({day,count:byStatus.reduce((n,m)=>n+(m.utc.slice(0,10)===day?m.count:0),0)}));
  const maximum=Math.max(1,...daily.map(d=>d.count));
  const rows=byStatus.filter(m=>!filter||m.utc.startsWith(filter));
  const total=rows.reduce((n,m)=>n+m.count,0);
  return <div className="wx-stack">
    <div className="wx-hours-days" role="group" aria-label="Filter by UTC day">
      {daily.map(({day,count})=><button type="button" key={day} aria-pressed={day===filter}
        title={day+' UTC'} onClick={()=>{setFilter(filter===day?'':day);setLimit(6);}}>
        <strong>{number(count)}<span className="wx-hours-reader"> {count===1?'error':'errors'} on </span></strong>
        <span className="wx-hours-meter"><i style={{height:(count?Math.max(count/maximum*100,4):0)+'%'}}/></span>
        <small>{day.slice(5).replace('-','/')}<span className="wx-hours-reader">/{day.slice(0,4)} UTC</span></small>
      </button>)}
    </div>
    <div className="wx-line">
      <div className="wx-actions">
        <label>Response code<select value={code} onChange={e=>{setCode(e.target.value);setFilter('');setLimit(6);}}>
          <option value="">All 5xx</option>
          {values.map(n=><option value={String(n)} key={n}>HTTP {n}</option>)}
        </select></label>
        <button type="button" className="wx-btn" disabled={!filter&&!code} onClick={()=>{setFilter('');setCode('');setLimit(6);}}>Clear filters</button>
      </div>
      <button type="button" className="wx-btn" onClick={()=>download(data)}>Download full week CSV</button>
    </div>
    <p role="status">{filter||'Full week'} · {number(total)} {total===1?'request':'requests'} · Showing {Math.min(rows.length,limit)} of {rows.length} groups</p>
    {!rows.length&&<p>No matching records on this date. Choose another day or clear the filters.</p>}
    {rows.slice(0,limit).map(row=><div key={[row.utc,row.host,row.status,row.method,row.origin].join('-')} className="wx-hours-row">
      <div className="wx-line"><strong>{minuteUtc(row.utc)}</strong><span className="wx-tag">{number(row.count)} {row.count===1?'request':'requests'}</span></div>
      <p>{row.host} · {row.method} /</p>
      <div className="wx-actions"><span>Cloudflare {row.status}</span><span>{row.origin===null?'No origin status':'Origin '+row.origin}</span></div>
      <small>{logAdvice(row)}</small>
    </div>)}
    {limit<rows.length&&<button className="wx-btn" type="button" onClick={()=>setLimit(n=>n+12)}>Show more times</button>}
  </div>;
}

export function HostingReview({data,expanded}:{data:CloudReport;expanded:boolean}){
  const e=data.errorSummary;
  const root=data.routes?.pages.find(p=>p.path==='/');
  if(!root?.serverErrors||data.days!==7)return null;
  return <details className="wx-inset wx-expand wx-hours" id="homepage-errors" open={expanded}>
    <summary>Homepage error times · {number(root.serverErrors)} of {number(root.requests)} requests</summary>
    <div className="wx-stack">
      <p>Only requests to the homepage from {data.starts} through {data.ends} UTC. Cloudflare counts can include bots, retries and repeated requests.</p>
      {!e?<p>A matching breakdown is unavailable. A seven-day sync can check for more detail. Review hosting logs before making changes.</p>:<>
        <div className="wx-hours-totals">
          <div><small>Origin returned 5xx</small><strong>{number(e.originErrors)}</strong></div>
          <div><small>No origin status</small><strong>{number(e.noOriginStatus)}</strong></div>
          {e.otherOrigin>0&&<div><small>Other origin status</small><strong>{number(e.otherOrigin)}</strong></div>}
        </div>
        <div>
          <strong>Highest minute · {minuteUtc(e.peakUtc)}</strong>
          <p>{number(e.peakCount)} {e.peakCount===1?'request':'requests'} in that minute. First shown for ties.</p>
        </div>
        <p>Check application and server logs for origin errors. If Cloudflare recorded no origin status, compare connection and hosting logs. The time indicates when a request failed. It cannot establish outage duration or lost leads.</p>
        {data.errorWindows?<ErrorLog data={data.errorWindows}/>:<p>Owners and editors can review the individual time groups.</p>}
        <small>{data.routes?.sampled||e.sampled?'Sampled estimates':'Cloudflare estimates'} · Detail collected {time(e.observedAt)} local · Times on the chart and in the export use UTC.</small>
      </>}
    </div>
  </details>;
}
