import {useEffect,useState} from 'react';
import type {Business,SettingsData,Website,WebsiteOnboardingDraft} from '../shared/types';
import {api,type SessionInfo} from './api';
import {call,within,errorMessage,time,sourceComparison,type SiteRow,type Summary} from './live';
import {RecoveryPanel,canRecover} from './RecoveryPanel';
import {GlobeIcon,ChevronIcon} from './icons';

export const canOwn=(s:SessionInfo,b:string)=>s.memberships.some(m=>m.role==='webxni_admin'||(m.businessId===b&&m.role==='business_owner'));
const adapterName=(s:SiteRow)=>s.platform==='wordpress'?'WordPress':s.platform==='parked'?'Parked':s.platform==='preview'?'Preview':s.observed.stack||s.adapter.replaceAll('-',' ');
const due=(s:SiteRow)=>s.renewOn?Math.ceil((Date.parse(s.renewOn)-Date.now())/86400000):Infinity;
const registryDue=(s:SiteRow)=>!!s.registryExpires&&Date.parse(s.registryExpires)-Date.now()<=30*86400000;
const verified=(s:SiteRow)=>s.authorized&&s.observed.home===200;
const readForm=(form:HTMLFormElement)=>Object.fromEntries(new FormData(form).entries()) as Record<string,string>;

export function AddSite({session,close,refresh,initial,host}:{session:SessionInfo;close:()=>void;refresh:()=>void;initial?:string;host?:string}){
  const [list,setList]=useState<Business[]>([]);
  const [b,setB]=useState(initial||'');
  const [drafts,setDrafts]=useState<WebsiteOnboardingDraft[]>([]);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [adapter,setAdapter]=useState<Website['adapter']>('custom');
  const admin=session.memberships.some(m=>m.role==='webxni_admin');
  const [version,setVersion]=useState(0);
  useEffect(()=>{api.businesses().then(x=>{const entries=x.businesses.filter(r=>canOwn(session,r.id));setList(entries);if(!b)setB(entries[0]?.id||'new');}).catch(e=>setError(errorMessage(e)));},[version]);
  useEffect(()=>{let show=true;setDrafts([]);if(b&&b!=='new')api.onboardingDrafts(b).then(x=>{if(show)setDrafts(x.drafts);}).catch(e=>setError(errorMessage(e)));
    return ()=>{show=false;};},[b,version]);
  async function run(work:()=>Promise<void>){
    setError('');setBusy(true);try{await work();setVersion(n=>n+1);refresh();}catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  function start(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget, data=readForm(form);
    void run(async()=>{
      if(b==='new'){
        const result=await call<{business:string}>('/api/portfolio',{name:data.name,industry:data.industry});
        setB(result.business);
      }else{
        await api.createOnboardingDraft(b,{name:data.name,adapter,canonicalDomain:data.domain,productionBranch:data.branch||'main',repository:data.repo||null});
      }
      form.reset();
    });
  }
  return <div className="wx-shade"><section className="wx-pop wx-stack" role="dialog" aria-label="Add website">
    <div className="wx-line"><h2>Add a website</h2><button className="wx-btn" onClick={close}>Close</button></div>
    <p>Save the details, review them and register the site. Registration leaves publishing locked.</p>
    {host&&<div className="wx-note">From Hostinger · {host}. Choose an existing business or create one. Domain verification and WordPress access are separate steps.</div>}
    <label className="wx-field">Business<select aria-label="Business" value={b} onChange={e=>setB(e.target.value)}>
      {admin&&<option value="new">+ New business</option>}{list.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
    {error&&<div role="alert" className="wx-feedback error">{error}</div>}
    {drafts.filter(row=>!host||row.canonicalDomain===host).map(row=><div className="wx-note" key={row.id}><div className="wx-grow">
      <strong>{row.name}</strong><small>{row.canonicalDomain} · {row.adapter} · {row.state}</small><small>{row.repository||'No repository'} · {row.productionBranch}</small>
    </div>{row.state==='registered'&&row.websiteId&&<a className="wx-btn" href={'/?site='+row.websiteId+'&tab=settings'}>Open site settings</a>}{(row.state==='approved'||row.state==='draft')&&<button className="wx-btn" disabled={busy} onClick={()=>void run(async()=>{
      const action=row.state==='draft'?'approve':'register';await api.onboardingAction(b,row.id,action);
    })}>{row.state==='draft'?'Approve details':'Register website'}</button>}</div>)}
    {(!host||!drafts.some(r=>r.canonicalDomain===host&&r.state!=='rejected'))&&<form key={b} onSubmit={start} className="wx-stack">
      <label className="wx-field">{b==='new'?'Business name':'Website name'}<input required name="name" minLength={2} maxLength={100}/></label>
      {b==='new'?<label className="wx-field">Industry<input name="industry" required minLength={2} maxLength={80}/></label>:<>
        <label className="wx-field">Domain<input name="domain" required placeholder="example.com" autoCapitalize="none" defaultValue={host} readOnly={!!host}/></label>
        <label className="wx-field">Site type<select disabled={!!host} value={adapter} onChange={e=>setAdapter(e.target.value as Website['adapter'])}>
          <option value="custom">WordPress or other hosted site</option><option value="astro-structured">Structured Astro</option>
          <option value="node-astro">Astro</option><option value="static-html">Static HTML</option></select></label>
        {adapter!=='custom'&&<div className="wx-cols">
          <label className="wx-field">GitHub repository<input name="repo" required placeholder="owner/repository"/></label>
          <label className="wx-field">Production branch<input name="branch" defaultValue="main" required/></label></div>}
      </>}
      <button className="wx-btn primary" disabled={busy||!b}>{b==='new'?'Create business':'Save onboarding draft'}</button>
    </form>}
  </section></div>;
}

export function Portfolio({sites,session,open,refresh,coverage,deleted,onDeleted}:{deleted:boolean;onDeleted:(show:boolean)=>void;coverage:()=>void;sites:SiteRow[];session:SessionInfo;open:(x:SiteRow)=>void;refresh:()=>void}){
  const [choice,setChoice]=useState('all'),[search,setSearch]=useState(''),[add,setAdd]=useState(false);
  const owner=session.memberships.some(m=>m.role==='business_owner'||m.role==='webxni_admin');
  const filter=owner&&deleted?'deleted':choice;
  function setFilter(value:string){
    const show=value==='deleted';
    setChoice(show?'all':value);
    if(show!==deleted)onDeleted(show);
  }
  const current=sites.filter(s=>s.state!=='deleted');
  const count=current.filter(s=>s.platform!=='parked'&&s.platform!=='preview');
  const visible=sites.filter(s=>(filter==='deleted'?s.state==='deleted':s.state!=='deleted')&&
    (['all','deleted'].includes(filter)||filter===s.platform||filter===s.state||filter==='maintenance'&&!!(s.livePaused||s.livePauseOn)||filter==='attention'&&!verified(s)||filter==='renew'&&due(s)<=30||filter==='registry'&&registryDue(s))
    &&[s.name,s.business,s.domain,s.repository,...s.aliases].join(' ').toLowerCase().includes(search.toLowerCase()));
  const removed=sites.length-current.length;
  return <div className="wx wx-stack">
    <div className="wx-line wx-pagehead"><div><h1>{filter==='deleted'?'Deleted websites':'Websites'}</h1>
      <p>{filter==='deleted'?'Choose a record to review recovery options. Restored sites start paused.':'Find a business, review its connections and open the site workspace.'}</p></div>
      {owner&&<div className="wx-actions"><a className="wx-btn" href="/?tab=priorities">Site priorities</a><button className="wx-btn" onClick={coverage}>Connections by website</button><button className="wx-btn primary" onClick={()=>setAdd(true)}>＋ Add website</button></div>}</div>
    {filter!=='deleted'&&<div className="wx-stats">
      <div><small>Sites on file</small><strong>{count.length}</strong><small>{current.length-count.length} parked or preview</small></div>
      <div><small>WordPress</small><strong>{current.filter(x=>x.platform==='wordpress').length}</strong><small>REST detected or confirmed</small></div>
      <div><small>Release matches</small><strong>{current.filter(x=>x.repositoryVerifiedAt&&x.deploymentVerifiedAt).length}</strong><small>Commit linked to deployment</small></div>
      <div><small>Renewals in 30 days</small><strong>{count.filter(s=>due(s)<=30).length}</strong><small>{count.filter(s=>!s.renewOn).length} without a date</small></div>
    </div>}
    {filter!=='deleted'&&count.some(registryDue)&&<div className="wx-note">
      <strong>Check registry dates within 30 days</strong>
      <div className="wx-actions">{count.filter(registryDue).sort((a,b)=>a.registryExpires!.localeCompare(b.registryExpires!)).map(s=>
        <a className="wx-btn" key={s.id} href={'/?site='+s.id+'&tab=settings'}>{s.registryDomain} · {s.registryExpires}</a>)}</div>
      <small>Confirm billing and auto-renewal with your registrar. Subscription dates are managed separately.</small>
    </div>}
    <div className="wx-card wx-directory">
      <div className="wx-filters">
        <input type="search" aria-label="Find website" placeholder="Search websites, domains or repositories" value={search} onChange={e=>setSearch(e.target.value)}/>
        <select aria-label="Website filter" value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="all">All websites</option><option value="repository">Repository sites</option><option value="wordpress">WordPress</option>
          <option value="renew">Subscription due in 30 days</option><option value="registry">Registry date within 30 days</option><option value="attention">Needs verification</option><option value="paused">Paused in Studio</option><option value="maintenance">Public pause or schedule</option>
          <option value="preview">Previews</option><option value="parked">Parked</option>{owner&&<option value="deleted">Deleted websites</option>}
        </select>
        {owner&&(removed>0||deleted)&&<button className="wx-btn" onClick={()=>{setSearch('');setFilter(deleted?'all':'deleted');}}>
          {deleted?'Current websites':'Deleted ('+removed+')'}</button>}
      </div>
      <div className="wx-dir-head"><span>Website</span><span>Platform</span><span>{filter==='deleted'?'Recovery':'Annual renewal'}</span><span>Studio status</span><span/></div>
      {visible.map(s=><button key={s.id} onClick={()=>open(s)} className="wx-dir-row"><div className="wx-actions">
        <span className="wx-emblem">{s.name[0]}</span><span className="wx-grow"><strong>{s.name}</strong><small>{s.domain}</small>{(!!s.livePaused||!!s.livePauseOn)&&<small className="wx-error">{s.livePaused?'Maintenance enabled':'Public pause · '+s.livePauseOn}</small>}</span></div>
        <span>{adapterName(s)}</span>{s.state==='deleted'?<span>{canRecover(s)?'Restore from GitHub':'Studio record'}</span>:
          <span className={due(s)<=30?'wx-error':''}>{s.renewOn||'No date'}</span>}
        <span className={'wx-tag '+(s.enabled&&verified(s)?'good':'warn')}>{s.state==='deleted'?'Deleted':s.state!=='active'?s.state:!s.enabled?'Paused':verified(s)?'Registered':'Check setup'}</span>
        <ChevronIcon/></button>)}
      {!visible.length&&<div className="wx-empty"><strong>No websites match this filter</strong></div>}
    </div>
    {add&&<AddSite session={session} close={()=>setAdd(false)} refresh={refresh}/>}
  </div>;
}

export function SiteSettings({site,owner,admin,refresh}:{site:SiteRow;owner:boolean;admin:boolean;refresh:()=>void}){
  const [renew,setRenew]=useState(site.renewOn||''),[dns,setDns]=useState(site.dnsRenewOn||'');
  const [align,setAlign]=useState(!!site.alignDns),[auto,setAuto]=useState(!!site.pauseOnExpiry);
  const [dialog,setDialog]=useState(''),[confirm,setConfirm]=useState(''),[reason,setReason]=useState('');
  const [busy,setBusy]=useState(false),[feedback,setFeedback]=useState(''),[error,setError]=useState('');
  const [proof,setProof]=useState(''),[hostDate,setHostDate]=useState('');
  useEffect(()=>{
    if(!site.authorized&&owner&&site.state!=='deleted')within<{dnsProof:string}>(site,'operations').then(x=>setProof(x.dnsProof)).catch(e=>setError(errorMessage(e)));
    if(admin&&site.state!=='deleted')within<Summary>(site,'connections').then(x=>setHostDate(x.platform?.hosts.find(h=>h.domain===site.domain)?.annualDate||'')).catch(()=>{});
  },[site.id,site.authorized,site.state]);
  const [registry,setRegistry]=useState({registeredDomain:site.registryDomain,expiresOn:site.registryExpires,checkedAt:site.registryChecked});
  async function checkRegistry(){
    setBusy(true);setError('');setFeedback('');
    try{
      const row=await within<{registeredDomain:string;expiresOn:string;checkedAt:string}>(site,'registry',{action:'check'});
      setRegistry(row);setFeedback('Registry checked. The saved dates are unchanged.');refresh();
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  async function apply(body:object){
    setBusy(true);setError('');setFeedback('');
    try{await within(site,'operations',body);setFeedback('Website settings saved.');setDialog('');setReason('');setConfirm('');refresh();}
    catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  const status=site.state,removed=status==='deleted',comparison=sourceComparison(site);
  const recovery=owner&&canRecover(site)&&(removed||!!site.hasSnapshot);
  return <div className="wx wx-stack">
    {recovery&&<RecoveryPanel key={site.id+site.state} site={site} refresh={refresh}/>}
    <div className="wx-card wx-stack">
      <div className="wx-line"><h2>Site record</h2><span className="wx-tag">{adapterName(site)}</span></div>
      <div className="wx-facts">{[
        ['Domain',site.domain],['Aliases',site.aliases.join(', ')||'None verified'],['Repository',site.repository||'No repository'],
        [site.verifiedSha?'Release branch':'Candidate branch',site.repository?site.branch:'—'],['Hosting project',site.deployment||'Pending'],['Verified commit',site.verifiedSha||'Pending'],
        ['Deployment version',site.deployedVersion||'Pending'],['Last inventory check',site.checkedAt?time(site.checkedAt):'Pending'],
        ['Observed tracking',site.observed.observedTag||'No tag confirmed'],['Website access',removed?'Disabled while deleted':!site.enabled?'Paused in Studio':site.authorized?'Allowed for discovery':'Setup required'],
      ].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>
      {site.notes&&<div className="wx-note">{site.notes}</div>}
      {comparison&&<div className="wx-inset wx-stack">
        <div className="wx-line"><strong>Build comparison</strong><small>{time(comparison.checkedAt)}</small></div>
        <p>{comparison.exact} of {comparison.attempted} sampled pages matched the rebuilt HTML byte for byte.
          {comparison.stylesheetDifference?' The pages differed only in a stylesheet reference. The live stylesheet contained one extra rule.':''}</p>
        <p>Confirm the deployment commit before publishing. These samples cover only the pages checked.</p>
        <a href={'https://github.com/'+site.repository+'/commit/'+comparison.sha} target="_blank" rel="noopener noreferrer">Inspect candidate {comparison.sha.slice(0,12)} on GitHub</a>
      </div>}
      {proof&&!removed&&<div className="wx-inset wx-stack">
        <strong>Verify your domain</strong>
        <p>Publish a DNS TXT record for _webxni.{site.domain} with this value. Verification enables discovery only.</p>
        <code className="wx-code">{proof}</code><button className="wx-btn" disabled={busy} onClick={()=>void apply({action:'verify'})}>Check TXT record</button>
      </div>}
    </div>
    {owner&&<>
      {!removed&&<div className="wx-card wx-stack">
        <h2>Annual subscription</h2>
        <p>Use the domain expiration date or set an independent yearly renewal. All dates use UTC. Studio does not charge a card or renew your domain.</p>
        {site.livePauseOn&&<div className="wx-note">Public pause approved for {site.livePauseOn} UTC. Changing dates here leaves this schedule in place. Review it in Live site.</div>}
        {!!site.enabled&&!!site.authorized&&/\.(com|org)$/.test(site.domain)&&<div className="wx-inset wx-stack">
          <div className="wx-line"><strong>Public registry {registry.expiresOn?'· '+registry.expiresOn:''}</strong>
            <button className="wx-btn" disabled={busy} onClick={()=>void checkRegistry()}>Check registry</button></div>
          {registry.registeredDomain&&registry.checkedAt&&<small>{registry.registeredDomain} · Checked {time(registry.checkedAt)}</small>}
          <p>The registry expiration can differ from the registrar’s billing date. Check the date with the registrar before saving.</p>
          {registry.expiresOn&&<div className="wx-actions">
            <button className="wx-btn" disabled={busy} onClick={()=>{setDns(registry.expiresOn!);setFeedback('Domain date filled in. Choose Save dates to apply it.');}}>Use registry date</button>
            {site.dnsRenewOn&&site.dnsRenewOn!==registry.expiresOn&&<span className="wx-tag">Different from saved date</span>}
          </div>}
        </div>}
        {hostDate&&<button className="wx-btn" onClick={()=>setDns(hostDate)}>Use Hostinger expiration · {hostDate}</button>}
        <div className="wx-cols"><label className="wx-field">Domain renewal date<input type="date" value={dns} onChange={e=>setDns(e.target.value)}/></label>
          <label className="wx-field">Subscription renewal date<input type="date" disabled={align} value={align?dns:renew} onChange={e=>setRenew(e.target.value)}/></label></div>
        <label className="wx-tick"><input type="checkbox" checked={align} onChange={e=>setAlign(e.target.checked)}/>Match the domain renewal date</label>
        <label className="wx-tick"><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/>Pause Studio work at renewal until I resume it</label>
        <div className="wx-actions">
          <button className="wx-btn primary" disabled={busy} onClick={()=>void apply({action:'subscription',renewOn:renew||null,dnsRenewOn:dns||null,alignDns:align,pauseOnExpiry:auto})}>Save dates</button>
          {(align?dns:renew)&&<button className="wx-btn" onClick={()=>{
            const v=align?dns:renew;const next=new Date(v+'T00:00:00Z');const month=next.getUTCMonth();next.setUTCFullYear(next.getUTCFullYear()+1);
            if(month!==next.getUTCMonth())next.setUTCDate(0);(align?setDns:setRenew)(next.toISOString().slice(0,10));
          }}>Add one year</button>}
        </div>
      </div>}
      <div className="wx-card wx-stack">
        <h2>{removed?recovery?'Restore the record only':'Restore website':'Website controls'}</h2>
        <p>{removed?'Restore the saved Studio settings and existing content. This action skips GitHub recovery and leaves the site paused.':
          'Pausing stops edits, releases, jobs and agent access in Studio. Public maintenance is managed separately in Live site. Deleting a record moves it to Deleted websites and clears integration secrets.'}</p>
        {site.reason&&<p>{site.reason}</p>}
        <div className="wx-actions">{(removed?['restore']:status==='paused'?['resume','delete']:['pause','delete']).map(action=>
          <button key={action} className={'wx-btn '+(action==='delete'?'danger':'')} onClick={()=>{setDialog(action);setConfirm('');setError('');}}>
            {action==='delete'?'Move to trash':action==='restore'?(recovery?'Restore record only':'Restore website'):action==='resume'?'Resume in Studio':'Pause in Studio'}</button>)}</div>
        {dialog&&<div className="wx-inset wx-stack">
          <strong>Confirm {dialog} for {site.domain}</strong>
          {dialog==='delete'&&<p>Moves the site out of daily use. Site credentials are removed, agent keys are revoked and saved content stays available for recovery.</p>}
          {dialog==='resume'&&<p>Agent keys and schedules must be re-enabled individually.</p>}
          <label className="wx-field">Type the domain to confirm<input value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>
          <label className="wx-field">Reason (optional)<input value={reason} maxLength={240} onChange={e=>setReason(e.target.value)}/></label>
          <div className="wx-actions"><button className="wx-btn danger" disabled={busy||confirm!==site.domain}
            onClick={()=>void apply({action:dialog,confirmDomain:confirm,reason})}>Confirm {dialog}</button>
            <button className="wx-btn" onClick={()=>setDialog('')}>Cancel</button></div>
        </div>}
      </div>
    </>}
    {(error||feedback)&&<div role="status" className={'wx-feedback '+(error?'error':'')}>{error||feedback}</div>}
  </div>;
}

export function Team({site}:{site:SiteRow}){
  const [data,setData]=useState<SettingsData|null>(null),[error,setError]=useState(''),[role,setRole]=useState('reviewer');
  const [busy,setBusy]=useState(false);
  async function run(work?:()=>Promise<unknown>){
    setBusy(true);setError('');
    try{if(work)await work();setData(await api.settings(site.businessId));}
    catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  useEffect(()=>{void run();},[site.businessId]);
  return <div className="wx wx-stack">
    {error&&<div role="alert" className="wx-feedback error">{error}</div>}
    {data?.permissions.manageTeam&&<form className="wx-card wx-stack" onSubmit={e=>{
      e.preventDefault();const form=e.currentTarget,fields=readForm(form);
      void run(async()=>{await api.inviteMember(site.businessId,{name:fields.name,email:fields.email,role:role==='business_owner'?'business_owner':role==='reviewer'?'reviewer':'editor',
        websiteId:['reviewer','editor'].includes(role)?site.id:undefined});form.reset();});
    }}>
      <h2>Grant access</h2><p>People need both a Studio role and permission to sign in through Cloudflare Access. This form does not send an email.</p>
      <div className="wx-cols"><label className="wx-field">Name<input name="name" required minLength={2}/></label>
      <label className="wx-field">Email<input type="email" required name="email"/></label></div>
      <label className="wx-field">Access level<select value={role} onChange={e=>setRole(e.target.value)}>
        <option value="reviewer">Reviewer · {site.domain}</option><option value="editor">Editor · {site.domain}</option>
        <option value="wide">Editor · all {site.business} sites</option>
        {data.permissions.manageOwners&&<option value="business_owner">Owner · all {site.business} sites</option>}</select></label>
      <button className="wx-btn primary" disabled={busy}>Grant access</button>
    </form>}
    <div className="wx-card"><h3>Team access</h3>
      {data?.members.filter(x=>!x.websiteId||x.websiteId===site.id).map(m=><div className="wx-row" key={m.membershipId}>
        <div className="wx-grow"><strong>{m.name}</strong><small>{m.email} · {m.scope}</small></div><span className="wx-tag">{m.role.replaceAll('_',' ')}</span>
        {m.scope!=='global'&&data.permissions.manageOwners&&<button disabled={busy} className="wx-btn" onClick={()=>{
          const next=m.role==='editor'?m.scope==='site'?'reviewer':'business_owner':'editor';
          if(confirm('Change '+m.name+' to '+next.replace('_',' ')+' for this '+m.scope+'?'))void run(()=>api.updateMemberRole(site.businessId,m.membershipId,next));
        }}>Change role</button>}
        {m.scope!=='global'&&(m.role!=='business_owner'||data.permissions.manageOwners)&&<button className="wx-btn danger" disabled={busy}
          onClick={()=>{if(confirm('Revoke this '+m.scope+' membership?'))void run(()=>api.revokeMember(site.businessId,m.membershipId));}}>Revoke</button>}
      </div>)}
    </div>
    <div className="wx-card"><h3>Business activity</h3>{data?.audit.map(e=><div className="wx-row" key={e.id}>
      <div className="wx-grow"><strong>{e.action}</strong><small>{e.actorName}</small></div><small>{time(e.createdAt)}</small></div>)}</div>
  </div>;
}
