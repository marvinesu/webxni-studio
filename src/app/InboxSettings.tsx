import {ExistingInbox} from './ExistingInbox';
import {useState,useEffect,type FormEvent} from 'react';
import {within,time,errorMessage,type SiteRow} from './live';
type Source={kind:'form'|'call';label:string;latest:string|null;updated:string};
type Settings={
  ready:boolean;canSend:boolean;endpoint:string;key?:string;sources:Source[];
  recipients:{id:string;name:string;email:string}[];
  delivery:{recipient:string;sender:string;updated:string}|null;
  history:{id:string;status:string;attempts:number;checks:number;error:string|null;updated:string;kind:string;path:string;received:string}[];
};
export function InboxSettings({site}:{site:SiteRow}){
  const [data,setData]=useState<Settings>();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[info,setInfo]=useState('');
  const [secret,setSecret]=useState(''),[source,setSource]=useState('');
  useEffect(()=>{const ctrl=new AbortController();
    within<Settings>(site,'inbox',undefined,ctrl.signal).then(setData).catch(e=>{if(!ctrl.signal.aborted)setError(errorMessage(e));});
    return ()=>ctrl.abort();
  },[site.id]);
  async function update(op:Record<string,unknown>,form?:HTMLFormElement){
    setBusy(true);setError('');setSecret('');setInfo('');
    try{
      const {key,...state}=await within<Settings>(site,'inbox',op);
      setData(state);form?.reset();
      if(key){setSecret(key);setSource(String(op.kind));}
      else setInfo(op.action==='check'?'Delivery status updated.':'Inbox settings saved.');
    }catch(e){setError(errorMessage(e));}
    finally{setBusy(false);}
  }
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=e.currentTarget;
    const details=Object.fromEntries(new FormData(form).entries());
    const action=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
    if(action==='disable'||action==='silence'){
      void update({action,confirmDomain:details.confirmDomain,...(action==='disable'?{kind:details.kind}:{})},form);
    }else if(action)void update({...details,action,...(action==='notify'?{authorize:true}:{})},form);
  }
  const confirm=<label className="wx-field">Type {site.domain} to confirm<input autoComplete="off" name="confirmDomain" required/></label>;
  return <div className="wx wx-stack">
    <div className="wx-line"><div><h2>Forms & alerts</h2><p>Route inquiries to this website’s Leads inbox.</p></div>
      <a className="wx-btn" href={'/?site='+site.id+'&tab=leads'}>Open inbox</a></div>
    <div role="status" className={'wx-feedback '+(error?'error':'')}>{busy?'Updating…':error||info}</div>
    {secret&&<section className="wx-card wx-stack" role="alert">
      <h3>Save this {source} key now</h3><p>Store it in your website’s server-side secrets. It will not be shown again.</p>
      <code className="wx-code">{secret}</code><div className="wx-actions"><button className="wx-btn" onClick={()=>{
        void navigator.clipboard.writeText(secret).then(()=>setInfo('Copied.')).catch(()=>setError('Select the key and copy it manually.'));
      }}>Copy key</button><button className="wx-btn primary" onClick={()=>{setSecret('');setInfo('');}}>Done</button></div></section>}
    <ExistingInbox site={site}/>
    {data&&<fieldset className="wx-stack" disabled={busy||!!secret}>
      <div className="wx-card wx-stack">
        <h3>Website sources</h3>
        <p>Connect a server-side form handler or call provider. Only signed events with confirmed consent are stored. A phone link click alone does not count as a call.</p>
        {!data.ready&&<p className="wx-note">Verify this domain and configure secure storage before enabling intake.</p>}
        <small>Private endpoint</small><code className="wx-code">{data.endpoint}</code>
        {(['form','call'] as const).map(kind=>{
          const active=data.sources.find(v=>v.kind===kind);
          const name=kind==='form'?'Website forms':'Call events';
          return <details className="wx-expand wx-inset" key={kind}>
            <summary>{name} · {active?active.label:'Disconnected'}</summary>
            <form className="wx-stack" onSubmit={submit}>
              {active&&<small>Key created {time(active.updated)} · {active.latest?'Last received '+time(active.latest):'No events yet'}</small>}
              <input name="kind" type="hidden" value={kind}/>
              <label className="wx-field">Source label<input name="label" maxLength={70} minLength={2} required defaultValue={active?.label||name}/></label>
              {confirm}
              {active&&<p className="wx-note">Rotating or revoking this key stops submissions using the previous key.</p>}
              <div className="wx-actions">
                <button className="wx-btn primary" disabled={!data.ready} value="enable">{active?'Rotate':'Create'} {kind} key</button>
                {active&&<button className="wx-btn danger" value="disable" formNoValidate>Revoke {kind} key</button>}
              </div>
            </form>
          </details>;
        })}
        <details className="wx-inset wx-expand"><summary>Connect your server</summary>
          <p>Use a private Cloudflare Worker service binding or a dedicated Access service identity. Never put the key in client-side code.</p>
          <p>Send JSON with a unique eventId, type, path and consent. Include a phone or email for forms and the outcome and duration for calls.</p>
          <code className="wx-code">HMAC-SHA256(key, timestamp + ".{site.id}." + rawBody)</code>
          <p>Send the Unix timestamp in seconds as X-Studio-Timestamp and the lowercase hexadecimal signature as X-Studio-Signature. Retry within five minutes or sign the same payload with a fresh timestamp.</p>
        </details>
      </div>
      <section className="wx-card wx-stack">
        <div className="wx-line"><h3>Email alerts</h3><span className={'wx-tag '+(data.delivery?'good':'')}>{data.delivery?'Enabled':'Off'}</span></div>
        <p>New leads stay in Studio. Resend sends a private inbox link to an active team member. Delivery status is checked separately.</p>
        {!data.canSend?<p className="wx-note">Outbound alerts can be connected in the production workspace.</p>:<>
          {data.delivery&&<p>{data.delivery.sender} → {data.recipients.find(v=>v.id===data.delivery?.recipient)?.email||'Access revoked'}</p>}
          <form onSubmit={submit} className="wx-stack">
            <label className="wx-field">Team recipient<select name="recipient" required defaultValue={data.delivery?.recipient||''}>
              <option value="">Choose a team member</option>{data.recipients.map(p=><option key={p.id} value={p.id}>{p.name} · {p.email}</option>)}
            </select></label>
            <label className="wx-field">Verified sender<input type="email" name="sender" required defaultValue={data.delivery?.sender} placeholder={'alerts@'+site.domain}/></label>
            <label className="wx-field">Resend API key<input name="key" type="password" required autoComplete="new-password"/></label>
            <small>Resend needs domain verification and access to send and check email. Provider charges may apply. Replacing settings cancels pending alerts.</small>
            {confirm}
            <label className="wx-tick"><input type="checkbox" required/>I authorize sending an email for each new lead to the selected member.</label>
            <div className="wx-actions"><button className="wx-btn primary" disabled={!data.ready} value="notify">Enable alerts</button>
              {data.delivery&&<button className="wx-btn danger" value="silence" formNoValidate>Disable alerts</button>}</div>
          </form>
        </>}
        {!!data.history.length&&<><h3>Recent deliveries</h3>{data.history.map(item=><div className="wx-row" key={item.id}>
          <div className="wx-grow"><strong>{item.kind} · {item.path}</strong><small>{time(item.updated)} · {item.attempts} attempts</small>
            {item.error&&<small>{item.error}</small>}</div><span className="wx-tag">{item.status}</span>
          {['accepted','delayed','unconfirmed'].includes(item.status)&&<button className="wx-btn"
            onClick={()=>update({action:'check',id:item.id,confirmDomain:site.domain})}>Refresh status</button>}
        </div>)}</>}
      </section>
    </fieldset>}
  </div>;
}
