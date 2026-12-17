import {useEffect,useState,type FormEvent} from 'react';
import type {KeywordResult,TargetList} from '../shared/keywords';
import {errorMessage,time,within} from './live';
import type {WorkProps} from './Assistant';

function Results({row}:{row:KeywordResult}){
  return <div className="wx-stack">
    <small>Search Console · {row.property} · {row.starts} to {row.ends} · Checked {time(row.checked)}</small>
    {row.impressions===null?<p>No rows returned for this query and page. Low-volume queries may be withheld by Google.</p>:
      <div className="wx-actions">
        <span className="wx-tag">Average position · {row.position?.toFixed(1)??'Unavailable'}</span>
        <span className="wx-tag">{row.impressions.toLocaleString()} impressions</span>
        <span className="wx-tag">{row.clicks?.toLocaleString()} clicks</span>
        {row.ctr!==null&&<span className="wx-tag">CTR · {(100*row.ctr).toFixed(2)}%</span>}
      </div>}
    {row.segments.length>0&&<details className="wx-expand"><summary>Device and country sample</summary>
      {row.segments.map((v,i)=><div key={i} className="wx-line">
        <strong>{v.device} · {v.country.toUpperCase()}</strong>
        <small>{v.impressions} impressions · {v.clicks} clicks · Average position {v.position.toFixed(1)}</small>
      </div>)}
    </details>}
  </div>;
}
const pathname=(url:string)=>{try{return new URL(url).pathname;}catch{return '';}};
export function Keywords({site,edit,owner,view,directory,days}:Omit<WorkProps,'go'>&{days:number}){
  const [data,setData]=useState<TargetList>();
  const [archived,setArchived]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('');
  const [version,bump]=useState(0);
  useEffect(()=>{
    let current=true;
    within<TargetList>(site,'keywords?days='+days).then(result=>{if(current)setData(result);})
      .catch(e=>{if(current)setError(errorMessage(e));});
    return ()=>{current=false;};
  },[site.id,days,version]);
  const items=data?.days===days?data.targets.filter(x=>!!x.active!==archived):[];
  const update=async(body:object,message:string,done?:()=>void)=>{
    setBusy(true);setError('');setStatus('');
    try{
      await within(site,'keywords',body);setStatus(message);done?.();bump(n=>n+1);
    }catch(e){setError(errorMessage(e));}
    finally{setBusy(false);}
  };
  const add=(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault();
    const form=e.currentTarget;
    void update({action:'add',...Object.fromEntries(new FormData(form))},'Keyword saved for this website.',()=>{
      form.reset();setArchived(false);
    });
  };
  return <details className="wx-card wx-expand">
    <summary>Keyword targets · {data?data.targets.filter(x=>x.active).length:'…'} active</summary>
    <fieldset className="wx-stack" disabled={busy}>
      <p>Track the exact query and destination page over {days} days. The target market is a planning label. Search Console reports averages across searches, with country and device samples when available.</p>
      {edit&&<form className="wx-inset wx-stack" onSubmit={add}>
        <div className="wx-cols">
          <label className="wx-field">Search phrase<input name="keyword" required minLength={2} maxLength={120} placeholder="Service and neighborhood"/></label>
          <label className="wx-field">Target market<input name="location" required minLength={2} maxLength={100} placeholder="City or region"/></label>
          <label className="wx-field">Target page path<input required name="path" maxLength={180} defaultValue="/" list="wx-target-pages" placeholder="/services/"/></label>
          <datalist id="wx-target-pages">{directory.documents.map(d=><option key={d.id} value={d.path}/>)}</datalist>
        </div>
        <small>Choose a page on {site.domain}. Use a path such as /services/ with a trailing slash.</small>
        <div><button className="wx-btn primary">Add keyword</button></div>
      </form>}
      {(busy||error||status)&&<p role="status" className={'wx-feedback '+(error?'error':'')}>{busy?'Working…':error||status}</p>}
      <div className="wx-line"><strong>{archived?'Archived':'Active'} · {items.length}</strong>
        <button className="wx-btn" type="button" onClick={()=>{setArchived(!archived);setError('');setStatus('');}}>{archived?'Active targets':'Archived targets'}</button></div>
      {!items.length&&<small>{data?'No targets in this list.':'Checking targets…'}</small>}
      {items.map(row=>{
        const path=pathname(row.target);
        const doc=directory.documents.find(d=>d.path===path);
        return <article key={row.id} className="wx-inset wx-stack">
          <div className="wx-line"><strong>{row.keyword}</strong><small>{row.location} · {path}</small></div>
          {!archived&&(row.current?<Results row={row.current}/>:<p>{data?.connected?'No check for this period yet.':'Connect Search Console to check this keyword.'}</p>)}
          {!!row.previous&&<details className="wx-expand"><summary>Earlier check</summary><Results row={row.previous}/></details>}
          <div className="wx-actions">
            {!archived&&owner&&data?.connected&&<button className="wx-btn primary" type="button"
              onClick={()=>void update({action:'sync',id:row.id,days},'Search Console check saved.')}>Check exact query</button>}
            {!archived&&doc&&<button type="button" className="wx-btn" onClick={()=>view(doc.id)}>Open target page</button>}
            {edit&&<button type="button" className="wx-btn" onClick={()=>void update({action:archived?'restore':'archive',id:row.id},archived?'Keyword restored.':'Keyword archived.')}>{archived?'Restore keyword':'Archive keyword'}</button>}
          </div>
        </article>;
      })}
    </fieldset>
  </details>;
}
