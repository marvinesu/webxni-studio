import {useEffect, useRef, useState, type FormEvent, type ReactNode} from 'react';
import {readGoogleClient} from './google-client';
import {api,type SessionInfo} from './api';
import {AddSite} from './Portfolio';
import {call,within,errorMessage,time,type SiteRow,type Summary} from './live';
import {CheckIcon,ChevronIcon,ExternalIcon} from './icons';
import './studio.css';

function Field({label,name,hint,type='text',value,optional=false}:{label:string;name:string;hint?:string;type?:string;value?:string;optional?:boolean}){
  return <label className="wx-field">{label}<input type={type} name={name} placeholder={hint} defaultValue={value} autoComplete="off"
    spellCheck={false} required={!optional} /></label>;
}
function Service({title,detail,connected,children,letter,color}:{title:string;detail:string;connected?:boolean;children:ReactNode;letter:string;color:string}){
  const panel=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    const query=new URLSearchParams(location.search);
    const key=({GH:'github',H:'hostinger',G:'google',CF:'cloudflare',W:'wordpress',C:'clarity',O:'openai',A:'anthropic'} as Record<string,string>)[letter];
    if(panel.current&&(query.get('setup')===key||key==='google'&&query.has('google'))){
      panel.current.open=true;
      panel.current.scrollIntoView({block:'start'});
    }
  },[letter]);
  return <details className="wx-service" ref={panel}>
    <summary><span className="wx-monogram" style={{color,background:color+'12'}}>{letter}</span>
      <span className="wx-grow"><strong>{title}</strong><small>{detail}</small></span>
      <span className={connected?'wx-tag good':'wx-tag'}>{connected?'Connected':'Set up'}</span><ChevronIcon/></summary>
    <div className="wx-service-body">{children}</div>
  </details>;
}
function Out({href,children}:{href:string;children:ReactNode}) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children} <ExternalIcon/></a>;
}
const formValues=(form:HTMLFormElement)=>Object.fromEntries(new FormData(form).entries()) as Record<string,string>;
type GoogleList={gsc:string[];ga4:{id:string;name:string}[]};
export function Connections({site,onUpdate}:{site:SiteRow;onUpdate?:()=>void}){
  const [summary,setSummary]=useState<Summary|null>(null);
  const [pending,setPending]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
  const [hostFilter,setHostFilter]=useState('');
  const [add,setAdd]=useState<{host:string;session:SessionInfo}>();
  const [properties,setProperties]=useState<GoogleList|null>(null);
  const read=()=>within<Summary>(site,'connections');
  useEffect(()=>{
    let live=true;
    read().then(data=>{if(live)setSummary(data);}).catch(e=>{if(live)setError(errorMessage(e));});
    return ()=>{live=false;};
  },[site.id]);
  async function run(work:()=>Promise<unknown>,success='Saved',form?:HTMLFormElement){
    if(pending)return;
    setPending(true);setError('');setMessage('');
    try{
      await work();
      form?.reset();
      setSummary(await read());
      setMessage(success);onUpdate?.();
    }catch(e){setError(errorMessage(e));}
    finally{setPending(false);}
  }
  const send=(body:unknown)=>within<Summary>(site,'connections',body);
  function uploadClient(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=e.currentTarget;
    const file=new FormData(form).get('oauth-file');
    form.reset();
    if(!summary||!(file instanceof File))return;
    const redirect=summary.callback;
    void run(async()=>{
      const credentials=await readGoogleClient(file,redirect);
      await send(credentials);
    },'OAuth client saved. Continue with Google.');
  }
  const save=(body:unknown,success?:string)=>run(()=>send(body),success);
  const submit=(map:(values:Record<string,string>)=>unknown,success?:string)=>(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault();
    const form=e.currentTarget;
    void run(()=>send(map(formValues(form))),success,form);
  };
  const standard=(name:string)=>summary?.connections.find(x=>x.provider===name);
  const ok=(name:string)=>standard(name)?.state==='connected';
  const disconnect=(provider:string,all=false)=><button type="button" className="wx-btn danger"
    onClick={()=>{if(window.confirm(all?'Disconnect '+provider+' across this Studio environment?':'Disconnect '+provider+' from '+site.domain+'?'))void save({action:'disconnect',provider,confirm:true},'Disconnected');}}>Disconnect</button>;
  async function manifest(){
    const result=await within<{url:string;manifest:unknown}>(site,'connections',{action:'github-manifest'});
    const url=new URL(result.url);
    if(url.origin!=='https://github.com')throw Error('GitHub origin mismatch');
    const form=document.createElement('form'),field=document.createElement('input');
    form.method='post';form.action=url.href;field.type='hidden';field.name='manifest';field.value=JSON.stringify(result.manifest);
    form.append(field);document.body.append(form);form.submit();form.remove();
  }
  const feedback=<div role="status" aria-live="polite" className={'wx-feedback '+(error?'error':'')}>{pending?'Checking the connection…':error||message}</div>;
  if(!summary)return <div className="wx">{error?feedback:'Opening connections…'}</div>;
  const platform=summary.platform;
  if(!summary.callback)return <div className="wx"><p>Only the website owner can change these connections.</p></div>;
  const host=platform?.hosts.find(h=>h.domain===site.domain&&h.websiteId===site.id&&h.match==='domain');
  const filtered=platform?.hosts.filter(h=>h.domain.includes(hostFilter.trim().toLowerCase()))||[];
  const info=(provider:string)=>{
    const record=standard(provider);
    if(!record)return null;
    const usage=summary.usage?.find(r=>r.provider===provider);
    return <div className="wx-note"><span><strong>{record.state}</strong> · {String(record.config.property||record.config.model||site.domain)} · {record.config.model?
      (record.config.shared?'Agency key':'Site key')+(record.config.dailyRuns===null?' · Provider limits only':' · '+record.config.dailyRuns+' calls per day'):time(record.lastSync)}</span>
      {provider==='ga4'&&!!record.config.measurementIds&&<p>Measurement IDs · {record.config.measurementIds} · {record.config.tagCheck==='matches'?'Public tag matched':record.config.tagCheck==='different'?'Check the different public tag':'Direct tag unconfirmed'}</p>}
      {!!record.config.model&&<p>{usage?usage.today+' requests today · '+usage.calls+' total · '+(usage.input+usage.output).toLocaleString()+' tokens reported · Last request '+time(usage.lastCall):'No requests on this website yet.'}</p>}
      {!!record.config.model&&!!usage?.unreported&&<p>Requests without complete token counts · {usage.unreported}. Check provider usage for charges.</p>}
      {!!record.config.model&&<a href={'/?site='+site.id+'&tab=agent'}>Open site assistant</a>}
      {record.lastError&&<p className="wx-error">{record.lastError}</p>}{disconnect(provider)}</div>;
  };
  return <div className="wx wx-connections">
    {feedback}
    {add&&<AddSite session={add.session} initial="new" host={add.host} close={()=>setAdd(undefined)} refresh={()=>void run(read,'Hosting matches updated')}/>}
    <div className="wx-scope"><span className="wx-tag">{summary.environment}</span>
      <span>{summary.secure?'Credentials are encrypted. Saved keys are never shown again.':'Set the Worker vault key before storing credentials.'}</span></div>
    <fieldset disabled={pending||!summary.secure}>
    {platform&&<>
      <h2 className="wx-sub">Administrator connections</h2>
      {platform.hints&&<p>Studio account <strong>{platform.hints.agency}</strong>. Use this account when authorizing agency services. An API key verifies access to a resource. Check the account at the provider.</p>}
      <p><a href="/?tab=coverage&section=agency">Manage shared models and account preferences</a></p>
      <Service title="GitHub App" letter="GH" color="#222539" connected={!!platform.github}
        detail="Create branches, check builds and review commits in selected repositories.">
        <p>Use a different private app for each environment. Choose <strong>Only select repositories</strong> and start with <strong>{site.repository||'the pilot repository'}</strong>. The app needs read access to Actions, checks, commit statuses and metadata, plus write access to contents and pull requests.</p>
        {platform.github?<div className="wx-line"><Out href={platform.github}>Install on selected repositories</Out>{disconnect('github',true)}</div>:
          <button type="button" className="wx-btn primary" onClick={()=>void run(manifest,'Opening GitHub…')}>Register with GitHub</button>}
        <details className="wx-inset"><summary>Use an existing GitHub App</summary>
          <form onSubmit={submit(({id,pem})=>({action:'github',id,pem}))}>
            <Field label="App ID" name="id"/><label className="wx-field">Private key in PEM format<textarea rows={4} name="pem" spellCheck={false} autoComplete="off" required/></label>
            <button className="wx-btn">Verify app</button>
          </form>
        </details>
      </Service>
      <Service title="Hostinger" letter="H" color="#6533b5" connected={!!platform.hostinger}
        detail={platform.hostinger?platform.hosts.length+' websites found in the hosting account':'Match hosted websites, WordPress installations and domain dates.'}>
        <p>Create a dedicated <Out href="https://hpanel.hostinger.com/profile/api">Hostinger API token</Out>. Studio checks your sites and installations. Enabling maintenance requires a separate confirmation.</p>
        <form onSubmit={submit(({key,domains,agency})=>({action:'hostinger',key:key||undefined,readDomains:!!domains,readAgency:!!agency}),'Hosting inventory refreshed')}>
          <Field name="key" type="password" optional={platform.hostinger} label={platform.hostinger?'Replacement API token (optional)':'API token'}/>
          <label className="wx-tick"><input type="checkbox" name="domains"/>Include domain expiration dates from the registrar</label>
          <label className="wx-tick"><input type="checkbox" name="agency"/>Include Agency hosting plans in this refresh</label>
          <div className="wx-line"><button className="wx-btn primary">{platform.hostinger?'Refresh websites':'Connect Hostinger'}</button>{platform.hostinger&&disconnect('hostinger',true)}</div>
        </form>
        {platform.hosts.length>0&&<>
          <label className="wx-field">Find a hosted website<input type="search" value={hostFilter} onChange={e=>setHostFilter(e.target.value)} placeholder="Search domains"/></label>
          <p>{platform.hosts.filter(h=>!h.websiteId).length} unregistered · {platform.hosts.filter(h=>h.wordpress).length} WordPress roots. Adding a site starts a draft. A refresh replaces the hosting list for this environment and keeps your saved Studio records.</p>
          <div className="wx-scroll wx-hosts">{filtered.map(h=><div className="wx-line" key={h.domain}>
            <div className="wx-grow"><strong>{h.domain}</strong>
              <small>{h.wordpress?'WordPress':'Hosted domain'} · {h.match==='trash'?'In trash':h.match==='alias'?'Alias of '+h.matchedDomain:h.websiteId?'Matched':'Needs onboarding'}
                {h.annualDate?' · Expires '+h.annualDate:''}</small></div>
            {h.websiteId?<a className="wx-btn" href={'/?site='+h.websiteId+'&tab='+(h.wordpress&&h.match==='domain'?'connections':'settings')}>
              {h.match==='trash'?'Review trash':h.match==='alias'?'Review site':h.wordpress?'Open connections':'Site settings'}</a>:
              <button type="button" className="wx-btn" onClick={()=>void run(async()=>setAdd({host:h.domain,session:(await api.session()).session}), '')}>Start onboarding</button>}
          </div>)}{!filtered.length&&<p>No matching domains.</p>}</div>
        </>}
      </Service>
    </>}
    <h2 className="wx-sub">Data for {site.domain}</h2>
    <Service title="Google Search Console & GA4" color="#2465c6" letter="G"
      detail={summary.googleConsent?'Google authorized. Choose a matching property for each source.':'Read search queries, traffic, engagement and key events.'} connected={ok('gsc')||ok('ga4')}>
      {platform&&<details className="wx-inset" open={!summary.googleConfigured}>
        <summary>Configure the Google OAuth client for {summary.environment}</summary>
        <ol><li>In <Out href="https://console.cloud.google.com/apis/library">Google Cloud</Out>, enable Search Console API, Google Analytics Admin API and Google Analytics Data API.</li>
          <li>Allow email verification, read-only Analytics and read-only Search Console. Add your account as a test user if needed.</li>
          <li>Create a <Out href="https://console.cloud.google.com/auth/clients">Web application client</Out> and use this exact redirect URI.</li></ol>
        <code className="wx-code">{summary.callback}</code>
        <form onSubmit={uploadClient}>
          <label className="wx-field">Google web client JSON<input type="file" name="oauth-file" required accept=".json,application/json"/></label>
          <small>Studio checks the redirect URI in this browser and saves only the client ID and secret. Use one client per environment.</small>
          <div><button className="wx-btn primary">Check and save client</button></div>
        </form>
        <details><summary>Enter the client details manually</summary>
        <form onSubmit={submit(v=>({action:'google-client',...v}),'OAuth client saved. Continue with Google.')}>
          <Field name="clientId" label="Client ID" hint="…apps.googleusercontent.com"/>
          <Field name="clientSecret" label="Client secret" type="password"/>
          <button className="wx-btn primary">Save OAuth client</button>
        </form></details>
      </details>}
      {new URLSearchParams(location.search).get('google')==='account-mismatch'&&
        <p role="alert" className="wx-error">Google did not confirm your Studio email. No connection was saved or replaced. Choose the verified account shown here.</p>}
      {summary.expectedGoogle&&<p>{summary.googleIdentity?'Google verified':'Use the same verified email as Studio'} · <strong>{summary.expectedGoogle}</strong></p>}
      {!summary.googleConsent&&new URLSearchParams(location.search).get('google')==='cancelled'&&
        <p className="wx-note">Google authorization was cancelled. You can restart it here.</p>}
      {!summary.googleConfigured&&!platform&&<p>The Studio administrator needs to configure the OAuth client first.</p>}
      {summary.googleConfigured&&!summary.googleConsent&&<button className="wx-btn primary" onClick={()=>void run(async()=>{
        const {url}=await within<{url:string}>(site,'connections',{action:'oauth'});
        if(new URL(url).origin!=='https://accounts.google.com')throw Error('Google origin mismatch');
        location.assign(url);
      },'Opening Google…')}>Continue with Google</button>}
      {summary.googleConsent&&<>
        <p>Metrics are filtered to this domain. Studio checks property access before importing data.</p>
        <p>Read-only consent is active. Review the exact website matches before importing data.</p>
        <a className="wx-btn primary" href="/?tab=coverage">Match Google properties across websites</a>
        <button className="wx-btn" onClick={()=>void run(async()=>setProperties(await within<GoogleList>(site,'connections',{action:'properties'})),'Available properties loaded')}>Choose properties</button>
        {(['gsc','ga4'] as const).map(p=><div key={p} className="wx-stack">
          <strong>{p==='gsc'?'Search Console':'Google Analytics 4'}</strong>
          {info(p)}
          {properties&&!standard(p)&&<form onSubmit={submit(({property})=>({action:'property',provider:p,property}),'Property verified and synchronized')}>
            <select aria-label={p+' property'} name="property" required defaultValue=""><option value="">Select property</option>
              {(p==='gsc'?properties.gsc.map(x=>({name:x,id:x})):properties.ga4).map(x=><option key={x.id} value={x.id}>{x.name}{x.name!==x.id?' · '+x.id:''}</option>)}
            </select>
            <button className="wx-btn primary" disabled={!properties[p].length}>Connect and sync</button>
            {!properties[p].length&&<p>No matching properties are available.</p>}
          </form>}
        </div>)}
        <button className="wx-btn danger" onClick={()=>{if(confirm('Revoke your Google access across all connected websites in this environment?'))void save({action:'revoke-google',confirm:true},'Google consent revoked');}}>Revoke Google account</button>
      </>}
    </Service>
    <Service title="Cloudflare Analytics" letter="CF" color="#b55227" connected={ok('cloudflare')} detail="Check traffic and browser performance on approved hostnames.">
      {info('cloudflare')}
      {platform&&<p>For several websites, <a href="/?tab=coverage">open Connections by website</a> and choose Match Cloudflare zones.</p>}
      <p>Use a dedicated <Out href="https://dash.cloudflare.com/profile/api-tokens">read-only API token</Out> for this zone. Grant Zone Read and Analytics Read. For browser measurements, grant Account Analytics Read on the owning account. No DNS or deployment access is needed.</p>
      <p>Studio checks {site.domain} and any confirmed www equivalent. Only aggregate counts and previously discovered public paths are requested. This connection never installs a tracking script.</p>
      <form onSubmit={submit(v=>({action:'cloudflare',...v,confirmDomain:site.domain}),'Zone checked. Open SEO & insights to review the 28-day report.')}>
        <Field label="Cloudflare read-only API token" name="key" type="password"/>
        <button className="wx-btn primary">Verify {site.domain}</button>
      </form>
      <p>To refresh daily, open Website → Assistant → Analytics refresh and select Cloudflare Analytics. The token stays in the encrypted vault for this site.</p>
    </Service>
    <Service title="Microsoft Clarity" letter="C" color="#ad5320" connected={ok('clarity')} detail="See scroll depth, engagement, dead clicks and errors by page and device.">
      {info('clarity')}
      {platform?.hints?.clarity&&<p>Use <strong>{platform.hints.clarity}</strong> to sign in to Microsoft Clarity. This is your account reminder.</p>}
      {platform&&<p><a href="/?tab=coverage&section=clarity">Review Clarity MCP projects</a> or use a project token below for recurring reports.</p>}
      <p>In <Out href="https://clarity.microsoft.com/projects">Clarity</Out>, open the project for this domain and go to Settings → Data Export. Generate an API token. Studio reads aggregate data for the last 72 hours.</p>
      <form onSubmit={submit(v=>({action:'clarity',...v}),'Export checked. Empty projects stay pending.')}>
        <Field label="Clarity project ID" name="project" value={site.observed.observedClarity||''}/>
        <Field label="Data Export API token" name="key" type="password"/>
        <button className="wx-btn primary">Verify export</button>
      </form>
    </Service>
    <h2 className="wx-sub">Content & automation for {site.domain}</h2>
    <Service title="WordPress" letter="W" color="#226f91" connected={ok('wordpress')} detail={site.observed.wpRest?'REST API found on this domain. Connect a dedicated WordPress user.':'Connect a self-hosted WordPress site over HTTPS.'}>
      {info('wordpress')}<p>Open <Out href={'https://'+site.domain+'/wp-admin/profile.php'}>WordPress profile</Out> for a dedicated editor. Create an application password. Keep the normal sign-in password private.</p>
      <form onSubmit={submit(v=>({action:'wordpress',...v}),'WordPress capabilities verified')}>
        <label className="wx-field">WordPress hostname<select name="host"><option>{site.domain}</option><option>www.{site.domain}</option></select></label>
        <Field label="Username" name="username"/><Field label="Application password" name="password" type="password"/>
        <button className="wx-btn primary">Check access</button>
      </form>
      {site.platform==='wordpress'&&!!site.authorized&&<div className="wx-inset wx-stack">
        <strong>Editing an Elementor page?</strong>
        <p>Prepare changes to supported widgets and preview an unpublished copy with the optional draft connector.</p>
        <div><a className="wx-btn" href={'/?site='+encodeURIComponent(site.id)+'&tab=pages&builder=1'}>Open Elementor drafts</a></div>
      </div>}
      {host?.wordpress===1&&<details className="wx-inset">
        <summary>Live maintenance mode · {host.maintenance||'status unknown'}</summary>
        <p>Maintenance mode affects visitors to {site.domain}. It is independent of your Studio subscription.</p>
        <button type="button" className="wx-btn" onClick={()=>void save({action:'maintenance',confirm:site.domain},'Checked hosting status')}>Check live status</button>
        {summary.environment!=='production'&&<p>To change maintenance mode, sign in to Studio in production.</p>}
        {host.maintenance&&summary.environment==='production'&&<form onSubmit={submit(v=>({action:'maintenance',confirm:v.confirm,enabled:host.maintenance!=='enabled'}),'Hosting status verified')}>
          <Field label={'Type '+site.domain+' to confirm'} name="confirm"/>
          <button className="wx-btn danger">{host.maintenance==='enabled'?'Return website to service':'Put live website in maintenance mode'}</button>
        </form>}
      </details>}
    </Service>
    {(['openai','anthropic'] as const).map(p=><Service key={p} title={p==='openai'?'OpenAI':'Anthropic Claude'} letter={p==='openai'?'O':'A'}
      color={p==='openai'?'#177963':'#b55227'} connected={ok(p)} detail={standard(p)?.config.shared?'Shared agency access · Scheduled work requires separate setup.':'Verify a model and set a daily limit. Background work starts only when enabled.'}>
      {info(p)}<p>Use a dedicated <Out href={p==='openai'?'https://platform.openai.com/api-keys':'https://console.anthropic.com/settings/keys'}>provider key</Out> and set a budget with the provider. Model calls can incur usage charges.</p>
      {!!standard(p)?.config.shared?<p>Disconnect this site before using a separate key. All other websites retain access.</p>:
      <form onSubmit={submit(({model,key,dailyRuns})=>({action:'model',provider:p,model,key,dailyRuns:Number(dailyRuns)}),'Model access verified')}>
        <Field label="API key" name="key" type="password"/>
        <Field label="Model ID" name="model" value={String(standard(p)?.config.model||(p==='openai'?'gpt-5-mini':'claude-sonnet-4-6'))}/>
        <label className="wx-field">Maximum calls per day<input name="dailyRuns" type="number" min="1" max="25" required defaultValue={Number(standard(p)?.config.dailyRuns||2)}/></label>
        <button className="wx-btn primary">Verify model</button>
      </form>}
    </Service>)}
    </fieldset>
  </div>;
}

export function SetupPage(){
  const [sites,setSites]=useState<SiteRow[]>([]);
  const query=new URLSearchParams(location.search);
  const provider=query.get('setup')||'1';
  const choose=['wordpress','clarity','openai','anthropic','cloudflare'].includes(provider);
  const [selected,setSelected]=useState(query.get('site')||'');
  const [account,setAccount]=useState(''),[error,setError]=useState('');
  useEffect(()=>{
    Promise.all([api.session(),call<{sites:SiteRow[]}>('/api/portfolio')]).then(([{session},inventory])=>{
      setAccount(session.email);
      setSites(inventory.sites.filter(x=>x.state!=='deleted'&&session.memberships.some(m=>m.role==='webxni_admin'||m.businessId===x.businessId&&m.role==='business_owner')));
    }).catch(e=>setError(errorMessage(e)));
  },[]);
  // Never fall back to another customer after a restricted or stale deep link.
  const site=selected?sites.find(x=>x.id===selected):choose?undefined:sites.find(x=>x.id==='daniels-main')||sites[0];
  const choices=provider==='wordpress'?[...sites].sort((a,b)=>Number(b.platform==='wordpress')-Number(a.platform==='wordpress')):sites;
  return <div className="wx wx-setup">
    <header><a href={'/?site='+(site?.id||'')}><span className="brand-mark">W</span>WebXNI Studio</a>
      <span>{account}</span></header>
    <main className="wx-setup-main">
      <a href={'/?site='+(site?.id||'')}>← Back to workspace</a>
      <div className="wx-line"><div><h1>Connections</h1><p>Manage the accounts Studio can use for this website.</p></div>
        {!!sites.length&&<label className="wx-field">Website<select aria-label="Website" value={site?.id||''} onChange={e=>{
          const id=e.target.value;
          setSelected(id);history.replaceState(null,'','/?'+new URLSearchParams({setup:provider,site:id}));
        }}>{!site&&<option value="" disabled>Choose a website</option>}
          {choices.map(s=><option key={s.id} value={s.id}>{s.domain}{provider==='wordpress'&&s.platform==='wordpress'?' · WordPress':''}</option>)}
        </select></label>}
      </div>
      {error?<p className="wx-error">{error}</p>:site?<Connections key={site.id} site={site}/>:sites.length?
        <p className="wx-note" role="status">{selected?'This website is unavailable or you do not have owner access. Choose a website to continue.':
          'Choose the website that owns this connection before entering credentials.'}</p>
        :account?<p>Owner access is required.</p>:<p>Checking access…</p>}
      <footer><CheckIcon/> Only verified owners can change these settings.</footer>
    </main>
  </div>;
}
