import {useState,useEffect} from 'react';
import type {InboxStatus} from '../shared/existing-inboxes';
import {within,time,errorMessage,type SiteRow} from './live';

export function ExistingInbox({site,compact=false}:{site:SiteRow;compact?:boolean}){
  const [data,setData]=useState<InboxStatus>(),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [selection,setSelection]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{
    const abort=new AbortController();
    within<InboxStatus>(site,'existing-inbox',undefined,abort.signal).then(setData)
      .catch(e=>{if(!abort.signal.aborted)setError(errorMessage(e));});
    return ()=>abort.abort();
  },[site.id]);
  async function submit(body:{action:string;id?:string;enabled?:boolean;accept?:boolean;domain?:string},success:string){
    setBusy(true);setMessage('');setError('');
    try{
      const result=await within<InboxStatus>(site,'existing-inbox',body);
      setData(result);setSelection(body.action==='review'?body.id||'':'');
      setMessage(success);
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  const source=data?.source;
  if(!source)return error?<div className="wx wx-feedback error" role="alert">{error}</div>:null;
  if(compact)return <div className="wx wx-line wx-inset wx-source-status">
    <div><strong>Website form · {source.enabled?'Sync on':'Paused'}</strong>
      <p>{source.imported} imported · {source.review} awaiting review · Last sync {time(source.lastSuccess)}</p></div>
    <a className="wx-btn" href={'/?site='+site.id+'&tab=inbox#existing'}>{source.review?'Review submissions':'Manage import'}</a>
  </div>;
  const contact=data.contact;
  const choose=(accept:boolean)=>{
    if(!selection||!contact)return;
    const text=accept?'Add this form to '+site.domain+' as a lead? No notification will be sent.':
      'Dismiss this submission? Studio will remove the pending copy. The original will stay in the website database.';
    if(confirm(text))void submit({action:'decide',id:selection,accept,domain:site.domain},accept?'Added to Leads. No notifications were sent.':'Dismissed. The original was preserved.');
  };
  return <fieldset className="wx-card wx-existing-inbox wx-stack" disabled={busy} id="existing">
    <div className="wx-line"><h3>Existing website form</h3>
      <span className={'wx-tag '+(source.enabled&&source.ready&&!source.lastIssue?'good':'warn')}>
        {!source.ready?'Binding unavailable':source.lastIssue?'Check connection':source.enabled?'Sync on':'Paused'}</span></div>
    <p>Studio reads new submissions from the database verified for {site.domain}. Edits stay in this inbox. Imports do not send alerts or establish marketing consent.</p>
    {source.mixed&&<div className="wx-note">This site shares its form database with a preview. Check each submission for test data before adding it to Leads. Pending items stay out of lead totals, exports and assistant reports.</div>}
    <div className="wx-facts">
      <div><small>Last successful read</small><strong>{time(source.lastSuccess)}</strong></div>
      <div><small>Imported</small><strong>{source.imported}</strong></div>
      {source.mixed&&<><div><small>Awaiting review</small><strong>{source.review}</strong></div>
        <div><small>Dismissed</small><strong>{source.dismissed}</strong></div></>}
    </div>
    {source.lastIssue&&<p className="wx-error">{source.lastIssue}</p>}
    <div className="wx-actions">
      {source.enabled&&source.ready&&<button type="button" className="wx-btn" onClick={()=>submit({action:'sync'},'Checked for new submissions.')}>Check now</button>}
      <button type="button" className="wx-btn" disabled={!source.enabled&&!source.ready} onClick={()=>{
        const verb=source.enabled?'Pause':'Resume';
        if(confirm(verb+' imports for '+site.domain+'? Previous submissions and decisions will be preserved.'))
          void submit({action:'toggle',enabled:!source.enabled,domain:site.domain},source.enabled?'Imports paused.':'Imports will resume on the next scheduled check.');
      }}>{source.enabled?'Pause imports':'Resume imports'}</button>
    </div>
    {source.enabled&&<small>Checks run about every 15 minutes. Each check can read up to 16 submissions.</small>}
    {(error||message||busy)&&<div className={'wx-feedback '+(error?'error':'')} role="status">{busy?'Updating…':error||message}</div>}
    {!!data.pending?.length&&<div className="wx-stack">
      <strong>Review submissions · {source.review}</strong>
      {data.pending.map(item=><div key={item.id} className="wx-inset wx-stack">
        <div className="wx-line"><strong>Received {time(item.received)}</strong>
          <button type="button" className="wx-btn" aria-expanded={selection===item.id}
            onClick={()=>{if(selection===item.id){setData({...data,contact:undefined});setSelection('');}
              else void submit({action:'review',id:item.id},'');}}>{selection===item.id?'Close details':'Review privately'}</button></div>
        {contact&&selection===item.id&&<>
          <div className="wx-facts">{Object.entries({Name:contact.name,Phone:contact.phone,Email:contact.email,Service:contact.service,
            Organization:contact.company,'Postal code':contact.postcode,Page:contact.path,Message:contact.message}).filter(([,v])=>v)
            .map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>
          <div className="wx-actions"><button type="button" className="wx-btn primary" onClick={()=>choose(true)}>Add to Leads</button>
            <button type="button" className="wx-btn" onClick={()=>choose(false)}>Dismiss submission</button></div>
        </>}
      </div>)}
      {source.review>data.pending.length&&<small>Review the oldest 50 items first.</small>}
    </div>}
  </fieldset>;
}
