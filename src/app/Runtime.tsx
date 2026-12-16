import {useEffect,useState} from 'react';
import {time,errorMessage,within,type SiteRow} from './live';
import {type RuntimeChange,type RuntimeKind,type RuntimePolicy,type RuntimeTags,type RuntimeSummary,hasTags,unavailable,tagLabels} from '../shared/runtime';

type Save=(body:object,success:string)=>Promise<void>;
const fields=Object.keys(tagLabels) as (keyof RuntimeTags)[];
const placeholders:RuntimeTags={analytics:'G-…',ads:'AW-…',clarity:'Project ID',meta:'Pixel ID'};
const patterns:RuntimeTags={analytics:'G\\-[A-Z0-9]{4,20}',ads:'AW\\-[0-9]{5,18}',clarity:'[a-z0-9]{5,24}',meta:'[0-9]{5,24}'};
function pairing(id:string) {
  const bytes=crypto.getRandomValues(new Uint8Array(32));
  const code=btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
  return 'wx1.'+id+'.'+code;
}
function Install({site,save}:{site:SiteRow;save:Save}){
  const [kind,setKind]=useState<RuntimeKind>(site.platform==='wordpress'?'wordpress':'worker');
  const [host,setHost]=useState(site.domain);
  const [code,setCode]=useState('');
  const [copied,setCopied]=useState(false);
  const [show,setShow]=useState(false);
  const wp=kind==='wordpress',url='/connectors/'+(wp?'webxni-studio-link':'webxni-worker')+'.zip';
  return <section className="wx-card wx-stack">
    <div className="wx-line"><h2>Connect the live website</h2><span className="wx-tag">Not connected</span></div>
    <p>Use the optional connector to schedule maintenance and manage visitor tracking. The website keeps its own hosting and DNS.</p>
    <div className="wx-cols">
      <label className="wx-field">Connector<select aria-label="Connector" value={kind} onChange={e=>setKind(e.target.value as RuntimeKind)}>
        <option value="wordpress">WordPress plugin</option><option value="worker">Cloudflare Worker</option></select></label>
      <label className="wx-field">Final HTTPS hostname<select value={host} onChange={e=>setHost(e.target.value)}>
        <option>{site.domain}</option><option>www.{site.domain}</option></select></label>
    </div>
    <div className="wx-inset wx-stack">
      <h3>1. Install on {host}</h3>
      <p>{wp?'In WordPress, open Plugins → Add Plugin → Upload Plugin. Install the ZIP and activate WebXNI Studio Link.':
        'Have your developer review the included README, wrap the current Worker and bind a dedicated D1 store. Get owner approval before deploying. Worker requests and D1 reads may incur charges.'}</p>
      <div className="wx-actions"><a className="wx-btn" download href={url}>{wp?'Download plugin':'Download Worker kit'}</a>
        <a href={url+'.sha256'} download>SHA-256 checksum</a></div>
    </div>
    {site.authorized?<div className="wx-inset wx-stack">
      <h3>2. Pair this website</h3>
      <p>Generate a private code and save it in {wp?'WordPress → Settings → WebXNI Studio':'the WEBXNI_PAIRING Worker secret'}. Keep the code out of chat, Git and browser scripts. It grants control of live settings.</p>
      <div className="wx-actions">
        {!code?<button className="wx-btn primary" onClick={()=>setCode(pairing(site.id))}>Generate pairing code</button>:<>
          <button type="button" className="wx-btn" onClick={()=>navigator.clipboard.writeText(code).then(()=>setCopied(true)).catch(()=>setShow(true))}>{copied?'Copied':'Copy code'}</button>
          <button type="button" className="wx-btn" onClick={()=>setShow(!show)}>{show?'Hide code':'Show code'}</button></>}
      </div>
      <form className="wx-stack" onSubmit={e=>{e.preventDefault();void save({action:'pair',kind,host,code},'Signed website connection verified.');}}>
        <label className="wx-field">Pairing code<input value={code} autoCapitalize="none" autoComplete="off" spellCheck={false}
          placeholder="Generate or enter the installed code" required type={show?'text':'password'} onChange={e=>{setCode(e.target.value.trim());setCopied(false);}}/></label>
        <button className="wx-btn primary" disabled={!code.startsWith('wx1.'+site.id+'.')}>Verify installed connector</button>
      </form>
    </div>:<p>Complete domain verification in Site &amp; renewal before pairing the connector.</p>}
  </section>;
}
function availability(p:RuntimePolicy){
  return p.paused?'In maintenance':p.pauseOn?'Pause at 00:00 UTC on '+p.pauseOn:'Serve normally';
}
function Difference({change}:{change:RuntimeChange}){
  const {before,after,purpose}=change;
  const rows=purpose==='tracking'?fields.filter(k=>before.tags[k]!==after.tags[k]).map(k=>[tagLabels[k],before.tags[k],after.tags[k]]):
    [['Manual maintenance',before.paused?'On':'Off',after.paused?'On':'Off'],['Pause date (UTC)',before.pauseOn,after.pauseOn]].filter(r=>r[1]!==r[2]);
  return <div className="wx-policy-changes">{rows.map(([label,from,to])=>
    <div key={label}><strong>{label}</strong><span>{from||'None'}</span><span aria-label="to">→</span><b>{to||'None'}</b></div>)}</div>;
}
function Review({change,allowed,domain,save}:{change:RuntimeChange;allowed:boolean;domain:string;save:Save}){
  const [confirm,setConfirm]=useState('');
  const tracking=change.purpose==='tracking';
  const paused=unavailable(change.after);
  return <section className="wx-card wx-stack">
    <div className="wx-line"><h2>{tracking?'Review visitor tracking':'Review public availability'}</h2><span className="wx-tag warn">Pending approval</span></div>
    <p>{change.host} · Review expires {time(new Date(change.expires*1000).toISOString())}</p>
    <Difference change={change}/>
    <p>{tracking?'These services may receive visitor activity after consent. Check the identifiers, privacy notice and existing scripts.':
      paused?'Visitors will see a temporary maintenance message. Long outages can affect search visibility.':
      change.after.pauseOn?'This date stays fixed until a new change is approved. Extended maintenance can affect search visibility.':
      'The connector will serve your website normally. Check any separate hosting maintenance controls.'}</p>
    <details><summary>Exact settings fingerprint</summary><code className="wx-code">{change.fingerprint}</code></details>
    {allowed?<label className="wx-field">Type {domain} to approve<input autoComplete="off" value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>:
      <p>Submit live changes in production. Preview cannot apply this proposal.</p>}
    <div className="wx-actions">
      {allowed&&<button className="wx-btn danger" disabled={confirm!==domain} onClick={()=>void save({action:'approve',id:change.id,
        fingerprint:change.fingerprint,confirmDomain:confirm,applyNow:true},'The website signed the exact settings. Check the public status below.')}>
        {tracking?'Approve tracking changes':paused?'Approve and pause website':'Approve availability changes'}</button>}
      <button className="wx-btn" onClick={()=>void save({action:'discard',id:change.id},'Proposal discarded.')}>Discard proposal</button>
    </div>
  </section>;
}
function Propose({site,policy,version,save}:{site:SiteRow;policy:RuntimePolicy;version:string;save:Save}){
  const [manual,setManual]=useState(policy.paused);
  const [date,setDate]=useState(policy.pauseOn||'');
  const future=site.renewOn&&site.renewOn>new Date().toISOString().slice(0,10)?site.renewOn:null;
  const [tags,setTags]=useState(policy.tags);
  return <>
    <section className="wx-card wx-stack">
      <h2>Public availability</h2>
      <p>Maintenance returns a temporary 503 response. Visitors cannot use the site. Your files and DNS stay in place.</p>
      <label className="wx-tick"><input type="checkbox" checked={manual} onChange={e=>setManual(e.target.checked)}/>Pause immediately until manually resumed</label>
      <label className="wx-field">Automatic public pause<select value={date} onChange={e=>setDate(e.target.value)}>
        <option value="">No scheduled pause</option>
        {future&&<option value={future}>On renewal · {future} at 00:00 UTC</option>}
        {policy.pauseOn&&policy.pauseOn!==future&&<option value={policy.pauseOn}>Previously approved · {policy.pauseOn}</option>}
      </select></label>
      {!future&&<p>Save a future annual date in Site &amp; renewal to schedule a public pause.</p>}
      {policy.pauseOn&&policy.pauseOn!==site.renewOn&&<p className="wx-feedback error">The live pause is set for {policy.pauseOn}. Your renewal date differs. Review and approve a new schedule to change it.</p>}
      <button className="wx-btn" disabled={manual===policy.paused&&date===(policy.pauseOn||'')} onClick={()=>void save({action:'availability',version,paused:manual,pauseOn:date||null},'Review the proposed availability change.')}>Review availability change</button>
    </section>
    <form className="wx-card wx-stack" onSubmit={e=>{e.preventDefault();void save({action:'tracking',version,tags},'Review the proposed tracking changes.');}}>
      <h2>Visitor tracking</h2>
      <p>Set public tag IDs only. Data reporting connections are separate. The connector asks for analytics and advertising consent before loading its tags. It cannot control scripts installed elsewhere.</p>
      <div className="wx-cols">{fields.map(k=><label className="wx-field" key={k}>{tagLabels[k]}
        <input value={tags[k]} placeholder={placeholders[k]} autoComplete="off" spellCheck={false} pattern={patterns[k]} maxLength={25}
          onChange={e=>setTags({...tags,[k]:e.target.value.trim()})}/></label>)}</div>
      <small>Leave an ID empty to turn that tag off. Clarity can record sessions. Verify masking and consent before enabling it.</small>
      <button className="wx-btn" disabled={fields.every(k=>tags[k]===policy.tags[k])}>Review tracking changes</button>
    </form>
  </>;
}

export function Runtime({site,refresh}:{site:SiteRow;refresh:()=>void}){
  const [data,setData]=useState<RuntimeSummary>();
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
  const [confirm,setConfirm]=useState('');
  const get=()=>within<RuntimeSummary>(site,'runtime');
  useEffect(()=>{
    let mounted=true;
    get().then(d=>{if(mounted)setData(d);}).catch(e=>{if(mounted)setError(errorMessage(e));});
    return ()=>{mounted=false;};
  },[site.id]);
  const save:Save=async(body,success)=>{
    if(busy)return;
    setBusy(true);setMessage('');setError('');
    try{
      setData(await within<RuntimeSummary>(site,'runtime',body));
      setConfirm('');setMessage(success);refresh();
    }catch(e){
      setError(errorMessage(e));
      await get().then(setData).catch(()=>{});
    }finally{
      setBusy(false);window.scrollTo({top:0,behavior:'smooth'});
    }
  };
  const link=data?.paired;
  return <fieldset disabled={busy} className="wx wx-stack wx-runtime">
    {(error||message||busy)&&<p role="status" className={'wx-feedback '+(error?'error':'')}>{error||(busy?'Checking settings…':message)}</p>}
    {data&&!data.allowed&&<div className="wx-note">Review only. Keep separate pairing keys for preview and production. Live changes require the production workspace.</div>}
    {!data?!error&&<p>Loading website settings…</p>:!link?<Install site={site} save={save}/>:<>
      <section className="wx-card wx-stack">
        <div className="wx-line"><h2>{link.host}</h2><span className={'wx-tag '+(link.visible?'good':'warn')}>{link.visible?'Homepage verified':'Check homepage'}</span></div>
        <div className="wx-facts">
          <div><small>Connector</small><strong>{link.kind==='worker'?'Cloudflare Worker':'WordPress'}</strong></div>
          <div><small>Approved setting</small><strong>{availability(link.policy)}</strong></div>
          <div><small>Last homepage result</small><strong>{link.publicStatus?'HTTP '+link.publicStatus:'Unavailable'}</strong></div>
          <div><small>Consent controls</small><strong>{hasTags(link.policy.tags)?'Configured':'Off'}</strong></div>
        </div>
        {link.error&&<p className="wx-feedback error">{link.error}</p>}
        <div className="wx-line"><small>Checked {time(link.checked)}</small><button className="wx-btn" onClick={()=>void save({action:'inspect'},'Checked the connector and public homepage.')}>Check website</button></div>
      </section>
      {data.changes.filter(x=>x.state==='ready').map(x=><Review key={x.id} change={x} allowed={data.allowed} domain={site.domain} save={save}/>)}
      <Propose key={link.version} site={site} version={link.version} policy={link.policy} save={save}/>
      <details className="wx-card">
        <summary>Disconnect website</summary>
        <div className="wx-stack"><p>Disconnecting erases the stored pairing key. Your website will keep its existing settings, including scheduled pauses. Clear them first or remove the connector from the site.</p>
          <label className="wx-field">Type {site.domain} to disconnect<input value={confirm} autoComplete="off" onChange={e=>setConfirm(e.target.value)}/></label>
          <button className="wx-btn danger" disabled={confirm!==site.domain} onClick={()=>void save({action:'detach',confirmDomain:confirm,keepWebsiteSettings:true},'Disconnected. The website kept its current settings.')}>Disconnect and keep website settings</button>
        </div>
      </details>
    </>}
    {!!data?.changes.length&&<section className="wx-card wx-stack"><h2>Change history</h2>
      {data.changes.map(x=><details className="wx-inset" key={x.id}>
        <summary>{x.purpose==='tracking'?'Tracking':'Availability'} · {x.state} · {time(x.created)}</summary>
        <Difference change={x}/>
        <p>Created by {x.createdBy}{x.approvedBy?' · Authorized by '+x.approvedBy:''}{x.confirmed?' · Confirmed '+time(x.confirmed):''}</p>
        {['uncertain','applying'].includes(x.state)&&<p>Check the signed website settings before trying another change.</p>}
        <code className="wx-code">{x.fingerprint}</code>
      </details>)}
    </section>}
  </fieldset>;
}
