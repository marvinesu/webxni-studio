import {useEffect,useRef,useState} from 'react';
import {clarityFile,hasTotals,type ClarityList,type ClaritySnapshot} from '../shared/clarity';
import {call,within,time,errorMessage} from './live';

type ImportFile=ReturnType<typeof clarityFile.parse>;
const plainHost=(s:string)=>s.toLowerCase().replace(/^www\./,'');
const name=(key:string)=>key.replace(/([A-Z])/g,' $1').toLowerCase();
function Statistics({data}:{data:Record<string,number|undefined>}){
  return <div className="wx-actions">{Object.entries(data).map(([k,v])=><span key={k} className="wx-tag">
    {name(k).replace(' percent','')} · {v?.toLocaleString(undefined,{maximumFractionDigits:2})}{k.endsWith('Percent')?'%':''}</span>)}</div>;
}
export function ClarityHistory({reports,remove}:{reports:ClaritySnapshot[];remove?:(id:string)=>void}){
  if(!reports.length)return null;
  return <section className="wx-card wx-stack">
    <h3>Clarity MCP reports</h3>
    <p>Administrator-reviewed files from Microsoft’s local helper. These are separate from live Data Export. Dates indicate the UTC range requested. Check the results in Clarity before making a decision.</p>
    {reports.map(({id,entry,importedAt,start,end},i)=><details key={id} className="wx-inset" open={i===0}>
      <summary>{start} – {end} · {entry.domain}</summary>
      <div className="wx-stack"><div className="wx-line"><a href={'https://clarity.microsoft.com/projects/view/'+entry.project+'/dashboard'} rel="noreferrer" target="_blank">Open project {entry.project}</a>
        <small>Imported {time(importedAt)}</small></div>
        {entry.dashboard==='returned'?<Statistics data={entry.visits}/>:<p>Dashboard · {entry.dashboard}</p>}
        {entry.citations==='returned'?<><strong>AI visibility</strong><Statistics data={entry.ai}/></>:<p>AI citations · {entry.citations}</p>}
        {remove&&<div><button className="wx-btn" onClick={()=>confirm('Remove this file from Studio history? The Microsoft project stays unchanged.')&&remove(id)}>Remove report</button></div>}</div>
    </details>)}
  </section>;
}
export function ClarityImport({refresh}:{refresh:()=>void}){
  const [open,setOpen]=useState(new URLSearchParams(location.search).get('section')==='clarity');
  const [list,setList]=useState<ClarityList>(),[input,setInput]=useState<ImportFile>();
  const [selected,select]=useState<string[]>([]),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false);
  const [error,warn]=useState(''),[saved,note]=useState<Record<string,string>>({});
  const stop=useRef<AbortController|null>(null);
  const anchor=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!open)return;
    const c=stop.current=new AbortController();
    call<ClarityList>('/api/portfolio?view=clarity',undefined,c.signal).then(setList).catch(e=>{if(!c.signal.aborted)warn(errorMessage(e));});
    if(new URLSearchParams(location.search).get('section')==='clarity')anchor.current?.scrollIntoView({block:'start'});
    return ()=>c.abort();
  },[open]);
  function saveList(){
    if(!list)return;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([JSON.stringify({format:'webxni-sites.v1',domains:list.sites.map(x=>x.domain)},null,2)],{type:'application/json'}));
    link.download='studio-websites.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000);
  }
  async function read(file:File){
    setBusy(true);setInput(undefined);select([]);setConfirm(false);note({});warn('');
    try{
      if(file.size>150000)throw Error();
      setInput(clarityFile.parse(JSON.parse(await file.text())));
    }catch{warn('Choose the JSON report from the Studio Clarity helper. Check project IDs, dates and duplicate domains.');}
    finally{setBusy(false);}
  }
  const rows=(input?.reports??[]).map(entry=>{
    const sites=list?.sites.filter(s=>plainHost(s.domain)===entry.domain)??[];
    const site=sites.length===1?sites[0]:null;
    const different=site&&[site.observed,site.linked,site.project].some(p=>p&&p.toLowerCase()!==entry.project.toLowerCase());
    const other=list?.sites.some(s=>s.id!==site?.id&&[s.linked,s.project,s.observed].some(p=>p?.toLowerCase()===entry.project.toLowerCase()));
    const reason=!site?'No unique verified website':different||other?'Project ID conflicts with another record':!hasTotals(entry)?'No recognized metrics':null;
    return {entry,site,reason};
  });
  const pending=rows.filter(r=>r.site&&!r.reason&&!saved[r.entry.project]?.startsWith('Saved'));
  const chosen=pending.filter(r=>selected.includes(r.entry.project));
  async function submit(){
    if(busy||!confirm||!input||!chosen.length)return;
    setBusy(true);warn('');
    const {start,end,version,captured}=input;
    for(const {entry,site} of chosen){
      const signal=stop.current?.signal;
      if(!site||signal?.aborted)break;
      try{
        const result=await within<{duplicate?:boolean}>(site,'clarity-snapshots',
          {action:'import',confirmDomain:site.domain,singleSite:true,report:{version,captured,start,end,entry}},signal);
        note(v=>({...v,[entry.project]:result.duplicate?'Saved earlier':'Saved'}));
      }catch(e){if(!signal?.aborted)note(v=>({...v,[entry.project]:errorMessage(e)}));}
    }
    setBusy(false);select([]);setConfirm(false);refresh();
  }
  return <div className="wx-card wx-stack wa-panel" ref={anchor}>
    <div className="wx-line"><div><h2>Microsoft Clarity MCP</h2><p>Match projects by domain and review seven-day reports, including AI citations when available.</p></div>
      <button className="wx-btn" disabled={busy} aria-controls="clarity-import" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'Close importer':'Review Clarity projects'}</button></div>
    <div hidden={!open} id="clarity-import">
      <fieldset className="wx-stack" disabled={busy}>
        <ol>
          <li><a download href="/connectors/webxni-clarity.zip">Download the local helper</a> and <a href="/connectors/webxni-clarity.zip.sha256">check its SHA-256</a>. Extract the ZIP on a computer with Node.js 24.</li>
          <li><button className="wx-btn" onClick={saveList} disabled={!list?.sites.length}>Download approved websites</button> Place the website list beside the helper to filter your projects.</li>
          <li>Run <code>sh start.sh</code> on Linux or Mac, or open <code>Start-Windows.cmd</code>. Sign in with <strong>{list?.account||'your Microsoft Clarity account'}</strong> and select your projects.</li>
          <li>Choose the resulting <code>clarity-*.json</code> file. Only selected project totals will be saved. For a continuous connection, use a Data Export token in each website’s settings.</li>
        </ol>
        <p>The <a href="https://learn.microsoft.com/en-us/clarity/third-party-integrations/clarity-mcp-server" target="_blank" rel="noreferrer">Microsoft server</a> handles sign-in on your computer. Studio cannot verify the email or authenticate uploaded files. Keep keys, recordings and visitor information out of uploads.</p>
        <label className="wx-field">Clarity report file<input type="file" accept=".json,application/json" disabled={!list} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void read(f);}}/></label>
        {error&&<p role="alert" className="wx-feedback error">{error}</p>}
        {input&&<><strong>{input.start} – {input.end} UTC · {input.reports.length} projects</strong>
          <div className="wx-actions"><button className="wx-btn" onClick={()=>{select(pending.map(r=>r.entry.project));setConfirm(false);}}>Select matched sites</button><button className="wx-btn" onClick={()=>{select([]);setConfirm(false);}}>Clear selection</button></div>
          {rows.map(({entry,site,reason})=><div key={entry.project} className="wx-inset wx-stack">
            <label className="wx-tick"><input type="checkbox" checked={selected.includes(entry.project)} disabled={!!reason||saved[entry.project]?.startsWith('Saved')}
              onChange={e=>{select(e.target.checked?[...selected,entry.project]:selected.filter(p=>p!==entry.project));setConfirm(false);}}/>{entry.domain} · {entry.project}</label>
            <Statistics data={{...entry.visits,...entry.ai}}/>
            <small>Dashboard · {entry.dashboard} / AI citations · {entry.citations}</small>
            {reason?<p>{reason}</p>:<a href={'https://clarity.microsoft.com/projects/view/'+entry.project+'/dashboard'} target="_blank" rel="noreferrer">Check this project in Microsoft Clarity</a>}
            {saved[entry.project]&&<p role="status">{saved[entry.project]} {site&&saved[entry.project].startsWith('Saved')&&<a href={'/?site='+site.id+'&tab=insights'}>See Insights</a>}</p>}
          </div>)}
          <label className="wx-tick"><input type="checkbox" disabled={!chosen.length} checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>I checked the Microsoft account, projects and dates. Each selected project covers only the website listed.</label>
          <div><button className="wx-btn primary" disabled={!confirm||!chosen.length} onClick={submit}>{busy?'Saving…':'Import '+chosen.length+(chosen.length===1?' report':' reports')}</button></div></>}
      </fieldset>
    </div>
  </div>;
}
