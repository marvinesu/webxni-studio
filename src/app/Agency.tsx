import {useEffect,useState} from 'react';
import {call,errorMessage} from './live';
import type {AgencyInfo,ModelProvider} from '../shared/agency';

const api='/api/portfolio?view=models';
const name={anthropic:'Anthropic Claude',openai:'OpenAI'};

function ModelControl({data,provider,save}:{data:AgencyInfo;provider:ModelProvider;save:(op:unknown,note:string)=>void}){
  const account=data.models.find(m=>m.provider===provider);
  const direct=data.sources.filter(s=>s.provider===provider);
  const [chosen,setSource]=useState(direct[0]?.id??'');
  const source=direct.find(s=>s.id===chosen);
  const [selected,select]=useState<string[]>([]);
  const [limit,setLimit]=useState<string>(String(account?.dailyLimit??''));
  const budget=limit===''?null:Number(limit);
  const available=data.available.filter(t=>!t.configured.includes(provider));
  const targetIds=new Set(selected);
  const targets=data.available.filter(t=>!account&&t.id===source?.id||!t.configured.includes(provider)&&targetIds.has(t.id))
    .map(({id,businessId,domain})=>({id,businessId,domain}));
  const invalid=budget!==null&&(!Number.isInteger(budget)||budget<1||budget>100000);
  const common={provider,confirm:true,generation:account?.generation};
  const warning=budget===null?'No daily cap in Studio. Your provider can charge for every request.':
    budget+' calls per UTC day shared across all linked websites.';
  const update=()=>{
    if(!targets.length||!account&&!source)return;
    if(!confirm('Allow '+name[provider]+' on '+targets.length+' selected websites? '+(account?'Existing budget applies.':warning)+
      ' Existing instructions and pauses stay in place. No new schedules or public changes.'))return;
    save(account?{...common,action:'extend',targets}:{action:'share',provider,confirm:true,targets,source:source!.id,
      model:source!.model,revision:source!.revision,dailyLimit:budget},'Model access updated.');
  };
  return <details className="wx-inset">
    <summary>{name[provider]} · {account?account.active+' active · '+account.domains.length+' linked':direct.length?'Share a verified connection':'No shared connection'}</summary>
    {!account&&!direct.length?<p>Verify a dedicated key under Connections in one active website. Return here to share it with selected sites.</p>:
    <div className="wx-stack">
      {account?<><div><strong>{account.model}</strong>
        <p>{account.count} calls reserved today · {account.input.toLocaleString()} input and {account.output.toLocaleString()} output tokens reported · {account.dailyLimit===null?'Provider limits only':account.dailyLimit+' calls per day'}</p>
        {!!account.unreported&&<p className="wx-inset">Requests without complete token counts today · {account.unreported}. Check provider usage for charges.</p>}</div>
        <details className="wx-inset"><summary>Review linked sites and remove access</summary>
          {account.domains.map(t=><div key={t.id} className="wx-line"><a href={'/?site='+t.id+'&tab=agent'}>{t.domain}</a>
            {!!account.managed&&<button className="wx-btn" onClick={()=>confirm('Remove shared '+name[provider]+' from '+t.domain+' and stop model schedules on this website?')&&
              save({...common,action:'remove',website:t.id},'Disconnected '+t.domain+'.')}>Remove</button>}</div>)}
          {!!account.managed&&<button className="wx-btn" onClick={()=>confirm('Remove this agency key from Studio and stop model jobs across all '+account.domains.length+' linked sites?')&&
            save({...common,action:'remove'},'Shared key removed from Studio. Revoke it at the provider if no longer needed.')}>Disconnect all {name[provider]} sites</button>}
        </details></>:<label className="wx-field">Connection to share
          <select value={chosen} onChange={e=>setSource(e.target.value)}>
            {direct.map(s=><option key={s.id} value={s.id}>{data.available.find(t=>t.id===s.id)?.domain} · {s.model}</option>)}
          </select></label>}
      {account&&!account.managed?<p>The administrator who connected this provider manages its budget and grants.</p>:<>
        <p>Only the connecting administrator and separately authorized site agents can run this shared model. Other website owners can disconnect their own site. Provider usage may incur charges.</p>
        <label className="wx-field">Agency calls per day
          <input type="number" min={1} max={100000} placeholder="Leave empty for provider limits only" value={limit} onChange={e=>setLimit(e.target.value)}/>
        </label>
        {invalid?<p role="alert">Enter a whole number from 1 to 100,000 or clear the field.</p>:<p>{warning}</p>}
        {account&&<div><button className="wx-btn" disabled={invalid||budget===account.dailyLimit} onClick={()=>confirm('Change this budget for every linked site? '+warning)&&
          save({...common,action:'limit',dailyLimit:budget},'Agency budget updated.')}>Save budget</button></div>}
        {(!account||available.length>0)&&<><strong>{account?'Add verified websites':'Choose websites'}</strong>
          {!account&&<p>The original website stays linked. The key moves into encrypted agency storage. Each site keeps its own data and instructions.</p>}
          <div className="wx-actions"><button className="wx-btn" onClick={()=>select(available.slice(0,account?100:99).map(t=>t.id))}>Select eligible sites</button>
            <button className="wx-btn" onClick={()=>select([])}>Clear selection</button></div>
          <div className="wa-targets">{available.map(t=><label key={t.id}>
            <input type="checkbox" checked={targetIds.has(t.id)} onChange={e=>select(e.target.checked?[...selected,t.id]:selected.filter(k=>k!==t.id))}/>
            <span>{t.domain}<small>{t.platform==='wordpress'?'WordPress':'Repository'}</small></span></label>)}</div>
          <p>New assistants can review public pages and prepare drafts. Existing profiles are preserved. Review each site's permissions before running paid or scheduled tasks.</p>
          <div><button className="wx-btn primary" disabled={!targets.length||targets.length>100||(!account&&(!source||invalid))||!!account&&budget!==account.dailyLimit} onClick={update}>
            {account?'Link':'Share with'} {targets.length} {targets.length===1?'website':'websites'}</button></div></>}
      </>}
    </div>}
  </details>;
}

export function Agency({refresh}:{refresh:()=>void}){
  const [data,show]=useState<AgencyInfo>();
  const [message,setMessage]=useState(''),[error,warn]=useState(''),[busy,setBusy]=useState(false),[revision,bump]=useState(0);
  const [open,expand]=useState(new URLSearchParams(location.search).get('section')==='agency');
  useEffect(()=>{
    const ctl=new AbortController();
    call<AgencyInfo>(api,undefined,ctl.signal).then(show).catch(e=>{if(!ctl.signal.aborted)warn(errorMessage(e));});
    return ()=>ctl.abort();
  },[]);
  async function save(op:unknown,note:string){
    if(busy)return;
    setBusy(true);warn('');setMessage('');
    try{show(await call<AgencyInfo>(api,op));bump(n=>n+1);setMessage(note);refresh();}
    catch(e){warn(errorMessage(e));}finally{setBusy(false);}
  }
  const shared=data?.models.map(m=>name[m.provider]+' · '+m.domains.length+' sites').join(' / ');
  return <div className="wx-card wx-stack wa-panel">
    <div className="wx-line"><div><h2>Agency accounts</h2>
      <p>{shared||'Share a verified model and choose which websites can use it.'}</p></div>
      <button className="wx-btn" aria-expanded={open} aria-controls="agency-settings" onClick={()=>expand(!open)}>{open?'Close settings':'Manage accounts'}</button></div>
    {error&&<p role="alert" className="wx-feedback error">{error}</p>}
    {message&&<p role="status">{message}</p>}
    <div hidden={!open} id="agency-settings">
      {data?<fieldset className="wx-stack" disabled={busy}>
        <p>Studio administrator <strong>{data.agency}</strong>. Use this account for agency services, including Search Console and GA4. Use the Microsoft account below for Clarity. Provider keys do not confirm an email address.</p>
        <form className="wx-stack" onSubmit={e=>{e.preventDefault();void save({action:'preferences',clarity:String(new FormData(e.currentTarget).get('clarity')).trim()},'Clarity account reminder saved.')}}>
          <label className="wx-field">Expected Microsoft account for Clarity<input type="email" maxLength={254} defaultValue={data.clarity} name="clarity"/></label>
          <div><button className="wx-btn">Save account reminder</button></div>
        </form>
        {(['anthropic','openai'] as const).map(provider=><ModelControl key={provider+revision} data={data} provider={provider} save={save}/>)}
      </fieldset>:!error&&<p role="status">Checking agency accounts…</p>}
    </div>
  </div>;
}
