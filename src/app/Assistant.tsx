import {requests,reviewFocus} from '../shared/priorities';
import {useEffect,useState,type FormEvent} from 'react';
import type {Directory} from '../shared/documents';
import {scopes,type AgentState,type Job,type Profile,type JobKind} from '../shared/tasks';
import {errorMessage,time,within,type SiteRow} from './live';
import {SparkIcon} from './icons';

export type WorkProps={site:SiteRow;directory:Directory;owner:boolean;edit:boolean;
  view:(doc:string,revision?:string)=>void;go:(tab:string,params?:{audit?:string;post?:string})=>void};
const tools:Record<JobKind,string>={audit:'SEO audit',research:'Source review',assist:'AI request',suggest:'Recommendation',
  draft:'Page draft',sync:'Analytics refresh','media-summary':'Media inventory','lead-summary':'Lead summary'};
const purposes:Record<string,string>={analysis:'Review content and performance',article:'Write a blog draft',page:'Improve a page',
  event:'Add an event to a page',media:'Suggest media improvements',leads:'Suggest lead follow-up priorities'};
const providers:Record<string,string>={ga4:'Google Analytics',gsc:'Search Console',clarity:'Microsoft Clarity',cloudflare:'Cloudflare Analytics'};
const names:Record<string,string>={'site:read':'Read pages','audit:run':'Run audits','lab:write':'Upload browser reports','analytics:read':'View analytics & audits','research:run':'Review public sources',
  'model:run':'Use a paid model','draft:write':'Prepare drafts','media:read':'Read media counts','media:upload':'Upload media','leads:summary':'Read lead counts'};
const timestamp=(v:number)=>time(new Date(v*1000).toISOString());
const label=(id:string)=>tools[id as JobKind]||providers[id.replace('sync-','')]||id;
function TaskDetails({site,job,view,go,retry}:{site:SiteRow;job:Job;retry?:()=>void}&Pick<WorkProps,'view'|'go'>){
  const [history,setHistory]=useState<Job['history']>();
  const [error,setError]=useState('');
  const r=job.result;
  const more=()=>void within<Job>(site,'agent?job='+job.id).then(x=>setHistory(x.history)).catch(e=>setError(errorMessage(e)));
  return <details className="wx-task" onToggle={e=>{if(e.currentTarget.open)more();}}>
    <summary><div className="wx-grow"><strong>{label(job.kind)}</strong> · {job.trigger}
      <small>{time(job.createdAt)} · {job.attempts} {job.attempts===1?'attempt':'attempts'}</small></div>
      <span className={'wx-tag '+(job.state==='completed'?'good':job.state==='failed'?'bad':'warn')}>{job.state}</span></summary>
    <div className="wx-stack">
      {job.error&&<div className="wx-error">{job.error}</div>}
      {job.kind==='assist'&&job.state==='failed'&&<small>Studio does not retry paid requests automatically. Check provider usage and any saved work before making a new request.</small>}
      {r&&<><strong>{r.summary}</strong>{r.notes&&<p style={{whiteSpace:'pre-wrap'}}>{r.notes}</p>}
        {r.counts&&<div className="wx-actions">{Object.entries(r.counts).map(([name,n])=><span className="wx-tag" key={name}>{name} · {n}</span>)}</div>}
        {r.proposal&&<div className="wx-diff"><strong>{r.proposal.field}</strong><del>{r.proposal.before}</del>
          <ins>{r.proposal.after}</ins><p>Measure {r.proposal.metric}</p></div>}
        {r.suggestions?.map((s,i)=><p key={i}>{s}</p>)}
        {r.evidence?.map((ev,i)=><div key={i} className="wx-inset"><a href={ev.url} rel="noreferrer" target="_blank">{ev.source} · {ev.url}</a>
          <p>{ev.observation}</p></div>)}
        <div className="wx-actions">
          {r.doc&&<button className="wx-btn primary" onClick={()=>view(r.doc!,r.revision)}>Compare revision {r.hash?.slice(0,9)}</button>}
          {r.articleId&&<button className="wx-btn primary" onClick={()=>go('blog',{post:r.articleId})}>Review in Blog</button>}
          {(job.kind==='lead-summary'||r.evidence?.some(e=>e.source.startsWith('Inquiries,')))&&<button className="wx-btn" onClick={()=>go('leads')}>Review leads</button>}
          {(job.kind==='media-summary'||r.evidence?.some(e=>e.source==='Media library inventory'))&&<button className="wx-btn" onClick={()=>go('media')}>Open media library</button>}
          {r.auditId&&<button className="wx-btn" onClick={()=>go('insights',{audit:r.auditId})}>Open this audit</button>}
        </div>
        {job.kind==='assist'&&!r.usage&&<small>Token counts unavailable. Check provider usage for charges.</small>}
        {r.usage&&<small>{r.usage.input} input tokens · {r.usage.output} output tokens</small>}</>}
      {retry&&['failed','retry'].includes(job.state)&&job.attempts<3&&!['assist','draft','suggest'].includes(job.kind)&&
        <button className="wx-btn" onClick={retry}>Retry</button>}
      <small>Requested by {job.requestedBy} · Run {job.id}</small>
      {history?.map(x=><div className="wx-line" key={x.number}><small>Attempt {x.number} · {time(x.started)} → {x.ended?time(x.ended):'in progress'}</small>
        {x.error&&<small className="wx-error">{x.error}</small>}</div>)}
      {error&&<p className="wx-error">{error}</p>}
    </div>
  </details>;
}

function ProfileSettings({initial,save}:{initial:Profile;save:(profile:Profile)=>void}){
  const [p,update]=useState(initial);
  return <form className="wx-stack" onSubmit={e=>{e.preventDefault();save(p);}}>
    <label className="wx-tick"><input type="checkbox" checked={p.enabled} onChange={e=>update({...p,enabled:e.target.checked})}/>Enable the assistant and external agents</label>
    <p>Manual audits still work while paused. Turning off the assistant stops scheduled tasks except analytics syncs. Resume each schedule explicitly.</p>
    <label className="wx-field">Model provider<select value={p.provider} onChange={e=>update({...p,provider:e.target.value as Profile['provider']})}>
      <option value="none">Built-in tools only</option><option value="openai">OpenAI</option><option value="anthropic">Anthropic Claude</option></select></label>
    <label className="wx-field">Verified business facts<textarea maxLength={4000} value={p.facts} onChange={e=>update({...p,facts:e.target.value})}
      placeholder="Services, locations, approved claims, hours and exclusions"/></label>
    <label className="wx-field">Style and audience<textarea maxLength={600} value={p.voice} onChange={e=>update({...p,voice:e.target.value})}/></label>
    <label className="wx-field">Editorial restrictions<textarea maxLength={1200} value={p.restrictions} onChange={e=>update({...p,restrictions:e.target.value})}/></label>
    <strong>Allowed tools</strong>
    <div className="wx-cols">{(Object.keys(tools) as JobKind[]).filter(k=>k!=='sync').map(k=>
      <label key={k} className="wx-tick"><input type="checkbox" checked={p.tools.includes(k)}
        onChange={e=>update({...p,tools:e.target.checked?[...p.tools,k]:p.tools.filter(v=>v!==k)})}/>{tools[k]}</label>)}</div>
    <p>Provider calls share these instructions, public content and site metrics. Leave private customer information and secrets out. Manage private keys under Connections and shared budgets under Agency accounts.</p>
    <button className="wx-btn primary">Save assistant settings</button>
  </form>;
}

type Action=(op:object,success:string)=>void;
const starterRequests=[
  {title:'SEO and speed',purpose:'analysis',prompt:'Prioritize three changes for search visibility, mobile speed and local inquiries. For each, identify a specific page, cite the evidence and give a metric to check after 28 days. Distinguish browser measurements from visitor data. Flag missing data.'},
  {title:'Security review',purpose:'analysis',prompt:'Review the supplied HTTPS response policies, public form destinations and insecure references only. Explain the visitor impact of any observed gaps and how a site owner could check a change in preview. Keep unknowns explicit.'},
  {title:'Review WordPress posts',purpose:'analysis',wordPress:true,prompt:'Review the selected WordPress article and the supporting pages for repeated content, placeholders and unanswered questions. Distinguish a missing permalink from a duplicate. Prioritize one editorial change, facts to verify and a measurement plan. Avoid deleting or redirecting posts.'},
  {title:'Calls and inquiries',purpose:'leads',tool:'lead-summary',prompt:'Use the 28-day aggregate counts to prioritize follow-up. Differentiate missed calls, signed forms, click events and delivery failures. Identify any missing connections before suggesting a change to the contact path. Do not invent a customer or send anything.'},
  {title:'Project photos',purpose:'media',tool:'media-summary',prompt:'Use the media inventory and public page copy to plan a small project gallery. Suggest placement and a checklist for captions, consent, alt text and file sizes. Do not infer the contents of unseen photos.'},
  {title:'Draft an article',purpose:'article',tool:'draft',prompt:'Draft a useful article answering a specific customer question supported by the selected pages. Keep the website language and verified service area. Add a practical next step, a search title and a concise description. Flag facts requiring approval in your reasoning.'},
  {title:'Update page copy',purpose:'page',tool:'draft',doc:true,prompt:'Prepare a clearer search title, description and main heading for the selected page. Keep verified facts, location, language and customer intent. Explain what changed, why, and the comparison metric.'},
  {title:'Add an event',purpose:'event',tool:'draft',doc:true,prompt:'Draft an event section using only the verified details below. Include the exact date and how to contact the business. Event details and date (YYYY-MM-DD) '},
] satisfies {title:string;purpose:string;tool?:JobKind;doc?:boolean;wordPress?:boolean;prompt:string}[];
function TaskForm({directory,owner,config,send,paths,billing,wordpress}:{directory:Directory;owner:boolean;config:Profile;send:Action;paths:string[];
  billing:AgentState['billing'];wordpress:boolean}){
  const focus=owner && config.enabled && config.provider!=='none' && config.tools.includes('assist') && config.tools.includes('research') &&
    billing?.canRun ? reviewFocus(new URLSearchParams(location.search).get('focus')) : undefined;
  const [kind,setKind]=useState<JobKind>(focus?'assist':'audit');
  const [purpose,setPurpose]=useState('analysis'),[prompt,setPrompt]=useState(focus?requests[focus]:''),[provider,setProvider]=useState('gsc');
  const [path,setPath]=useState('/'),[cycle,setCycle]=useState(0);
  const [support,setSupport]=useState<string[]>([]),[history,setHistory]=useState(false);
  const options=paths.filter(v=>v!==path);
  const sources=support.filter(v=>options.includes(v));
  const research=sources.length?{sources}:{};
  const pageModel=kind==='assist'&&['page','event'].includes(purpose);
  const schedulable=owner&&!pageModel&&(kind==='sync'||config.enabled&&config.tools.includes(kind));
  const doc=directory.documents.find(x=>x.path===path);
  const interval=schedulable?cycle:0;
  const paid=kind==='assist';
  const feature=purpose==='leads'?'lead-summary':purpose==='media'?'media-summary':pageModel||purpose==='article'?'draft':null;
  const missingResearch=paid&&!config.tools.includes('research');
  const disabledTool=!!feature&&!config.tools.includes(feature);
  const [days,setDays]=useState(28);
  const blocked=billing===null||billing?.canRun===false;
  const presets=starterRequests.filter(p=>(!p.wordPress||wordpress)&&(!p.tool||config.tools.includes(p.tool))&&(!p.doc||directory.documents.length));
  const missingDate=paid&&purpose==='event'&&!/\b\d{4}-\d{2}-\d{2}\b/.test(prompt+' '+config.facts);
  function start(value:string){
    const preset=presets.find(r=>r.title===value);
    if(!preset||prompt&&!starterRequests.some(x=>x.prompt===prompt)&&!confirm('Replace your current instructions with this example?'))return;
    setKind('assist');setPurpose(preset.purpose);setPrompt(preset.prompt);setCycle(0);
    if(preset.doc&&!doc)setPath(directory.documents[0].path);
    setSupport([]);setHistory(false);
  }
  function run(e:FormEvent){
    e.preventDefault();
    const task=kind==='sync'?{kind,provider,days}:paid?{kind,purpose,prompt,path,...research,...(history?{useHistory:true}:{}),...(pageModel?{doc:doc?.id,parent:doc?.head}:{})}:
        kind==='research'?{kind,path,...research}:kind==='audit'?{kind,path}:{kind};
    if(interval&&!confirm('Save this as the active '+label(kind)+' schedule for the site? It starts on the next scheduler tick.'+(paid?' Provider charges may apply to each run.':'')))return;
    send(interval?{action:'schedule',task,intervalHours:interval}:{action:'run',task},interval?'Schedule saved.':'Run recorded.');
  }
  return <form className="wx-stack" onSubmit={run}>
    {paid&&focus&&prompt===requests[focus]&&<p className="wx-note">Review these instructions. Select historical totals below to include the dated site counts. Nothing runs or incurs provider charges until you submit.</p>}
    {owner&&config.enabled&&config.tools.includes('assist')&&!missingResearch&&config.provider!=='none'&&<div className="wx-inset wx-stack">
      {billing?.model&&<div className="wx-actions"><strong>{billing.model}</strong><span className="wx-tag">{billing.shared?'Agency model':'Site model'}</span>
        <span className="wx-tag">{billing.dailyRuns===null?'Provider limits only':billing.dailyRuns+' calls per UTC day'+(billing.shared?' across sites':'')}</span></div>}
      {blocked?<p>{billing?.shared?'The agency administrator manages paid requests for this site.':'Verify this provider in Model connections.'}</p>:
        <><label className="wx-field">Start from a request<select value="" onChange={e=>start(e.target.value)}>
          <option value="">Choose an example to edit</option>
          {presets.map(p=><option key={p.title}>{p.title}</option>)}
        </select></label>
        <small>Choosing an example fills in the form. You choose when to run it. Paid requests use the connected provider.</small></>}
    </div>}
    <div className="wx-cols">
      <label className="wx-field">Task<select value={kind} onChange={e=>{setKind(e.target.value as JobKind);setCycle(0);setSupport([]);setHistory(false);}}>
        {Object.entries(tools).filter(([k])=>!['draft','suggest'].includes(k)&&(owner||!['assist','sync'].includes(k)))
          .map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      {paid&&<label className="wx-field">Request<select value={purpose} onChange={e=>{setPurpose(e.target.value);setCycle(0);}}>
        {Object.entries(purposes).map(([k,v])=><option value={k} key={k} disabled={['event','page'].includes(k)&&!directory.documents.length}>{v}</option>)}
      </select></label>}
      {kind==='sync'&&<><label className="wx-field">Provider<select value={provider} onChange={e=>{setProvider(e.target.value);setDays(e.target.value==='clarity'?3:28);}}>
        {Object.entries(providers).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="wx-field">Period<select value={days} onChange={e=>setDays(+e.target.value)}>
          {(provider==='clarity'?[1,2,3]:provider==='cloudflare'?[7,28]:[7,28,90]).map(x=><option key={x} value={x}>{x} days</option>)}</select></label></>}
      {['audit','research','assist'].includes(kind)&&<label className="wx-field">Page path<input value={path} required pattern="/.*" list="wx-known"
        onChange={e=>{setPath(e.target.value);setSupport(list=>list.filter(s=>s!==e.target.value));}}/><datalist id="wx-known">
          {(pageModel?directory.documents.map(x=>x.path):paths).map(p=><option key={p} value={p}/>)}</datalist></label>}
      {schedulable&&<label className="wx-field">Frequency<select value={interval} onChange={e=>setCycle(+e.target.value)}>
        <option value={0}>Run once</option>{!paid&&<option value={6}>Every six hours</option>}
        <option value={24}>Daily</option><option value={168}>Weekly</option><option value={720}>Every 30 days</option>
      </select></label>}
    </div>
    {(kind==='research'||paid)&&!!options.length&&<div className="wx-inset wx-stack">
      <label className="wx-field">Supporting pages<select value="" disabled={sources.length>=3} onChange={e=>{
        const choice=e.target.value;
        if(choice&&!sources.includes(choice))setSupport([...sources,choice]);
      }}>
        <option value="">{sources.length>=3?'Three pages selected':'Add a page from this website'}</option>
        {options.filter(p=>!sources.includes(p)).map(p=><option key={p} value={p}>{p}</option>)}
      </select></label>
      {sources.map(p=><div className="wx-line" key={p}><span className="wx-grow">{p}</span>
        <button type="button" className="wx-btn" aria-label={'Remove '+p} onClick={()=>setSupport(sources.filter(v=>v!==p))}>Remove</button></div>)}
      <small>Choose up to three additional sources. Studio checks them again on every run.</small>
    </div>}
    {paid&&<><label className="wx-field">Instructions<textarea required minLength={5} maxLength={1600} value={prompt} onChange={e=>setPrompt(e.target.value)}
      placeholder="Describe the goal and any facts the result must preserve. Avoid personal data."/></label>
      <label className="wx-tick"><input type="checkbox" checked={history} onChange={e=>setHistory(e.target.checked)}/>Include the latest historical totals per provider and Cloudflare estimates</label>
      <small>Shares dated counts, including reviewed Clarity reports{wordpress?' and WordPress post checks':''}. Imported page labels, property IDs and email content stay private.</small>
      {purpose==='leads'&&<small>Includes aggregate lead stages, call outcomes and alert status. Contact details and messages stay in Studio.</small>}
      {purpose==='media'&&<small>Includes counts from the media library. Photos and videos stay in Studio.</small>}
      {purpose==='analysis'&&wordpress&&<small>For a post review, choose its public path and any supporting posts, then select historical totals to include the latest WordPress checks.</small>}
      {missingDate&&<p className="wx-error">Supply a verified event date in YYYY-MM-DD format.</p>}
      <p>{config.provider==='none'||!config.enabled||!config.tools.includes('assist')?'Enable AI requests and choose a connected provider in Assistant settings.':
        'Uses '+config.provider+'. Provider charges may apply. Review facts before publishing.'}</p>
      {missingResearch&&<p className="wx-error">Enable Source review in Assistant settings to use public pages.</p>}
      {feature&&disabledTool&&<p className="wx-error">Enable {tools[feature]} in Assistant settings for this request.</p>}
      {pageModel&&!doc&&<p className="wx-error">Choose an imported page.</p>}</>}
    <button className="wx-btn primary" disabled={pageModel&&!doc||paid&&(missingDate||blocked||missingResearch||disabledTool||config.provider==='none'||!config.enabled||!config.tools.includes('assist'))}>
      <SparkIcon/>{interval?'Save schedule':paid?'Run with '+config.provider:'Run now'}</button>
  </form>;
}

export function Assistant({site,directory,owner,edit,view,go}:WorkProps){
  const [state,setState]=useState<AgentState>();
  const [error,setError]=useState(''),[message,setMessage]=useState('');
  const [token,setToken]=useState('');
  const [busy,setBusy]=useState(false),[generating,setGenerating]=useState(false);
  const [seq,bump]=useState(0);
  async function refresh(){
    setError('');
    try{setState(await within<AgentState>(site,'agent'));}
    catch(e){setError(errorMessage(e));}
  }
  useEffect(()=>{void refresh();},[site.id]);
  async function send(op:object,msg:string){
    const paid='action' in op&&op.action==='run'&&'task' in op&&(op.task as {kind?:string})?.kind==='assist';
    setBusy(true);setGenerating(paid);setError('');setMessage('');
    try{
      const x=await within<AgentState&Job&{token?:string}>(site,'agent',op);
      if(x.token)setToken(x.token);
      if(x.jobs)setState(x);else await refresh();
      if(x.state==='failed')setError(x.error||'Task failed. Open the run for details.');
      else setMessage(msg+(x.result?' '+x.result.summary:''));
      if('action' in op&&op.action==='profile')bump(x=>x+1);
    }catch(e){setError(errorMessage(e)+(paid?' Check run history and provider usage before starting another paid request.':''));}
    finally{setBusy(false);setGenerating(false);}
  }
  function issue(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    if(data.getAll('scope').length===0)return setError('Select at least one permission.');
    if(data.getAll('scope').includes('model:run')&&!confirm('Allow this identity to use the selected paid model? Every request may incur charges. Check the agency or site budget first.'))return;
    void send({action:'issue',scopes:data.getAll('scope'),label:data.get('label'),days:Number(data.get('days')),serviceId:data.get('serviceId')},'Key created.');
  }
  return <div className="wx wx-stack">
    <div className="wx-line"><div><h2>Site assistant</h2><p>Review findings and prepare drafts. Every publication requires a separate owner decision.</p></div>
      <button className="wx-btn" disabled={busy} onClick={refresh}>Refresh</button></div>
    <div role="status" className={'wx-feedback '+(error?'error':'')}>{generating?'Checking the sources and preparing your draft or analysis. The model can take up to 90 seconds.':busy?'Working…':error||message}</div>
    {state&&<fieldset disabled={busy} className="wx-stack">
      <div className="wx-line"><div className="wx-actions">
        <span className={'wx-tag '+(state.profile.enabled?'good':'')}>{state.profile.enabled?'Assistant enabled':'Assistant paused'}</span>
        <span className="wx-tag">{state.profile.provider==='none'?'Built-in tools':state.profile.provider}</span>
        {owner&&<button className="wx-btn" onClick={()=>go('connections')}>Model connections</button>}
      </div></div>
      {edit&&<section className="wx-card wx-stack"><h3>New task</h3><TaskForm directory={directory} billing={state.billing} wordpress={site.platform==='wordpress'} paths={state.sources??directory.documents.map(x=>x.path)} config={state.profile} owner={owner} send={send}/></section>}
      {owner&&<details className="wx-card wx-expand"><summary>Assistant settings</summary>
        <ProfileSettings key={seq} initial={state.profile} save={profile=>send({action:'profile',profile},'Settings saved.')}/>
      </details>}
      {!!state.schedules.length&&<section className="wx-card wx-stack"><h3>Schedules</h3>
        {state.schedules.map(x=><div key={x.id} className="wx-row">
          <div className="wx-grow"><strong>{label(x.kind)}</strong><small>Every {x.intervalHours} h · {x.enabled?'Next run '+timestamp(x.nextRun):'Paused'}</small>
            {owner&&<small>{[x.options.path,x.options.purpose,x.options.prompt,Array.isArray(x.options.sources)&&x.options.sources.join(', '),x.options.useHistory&&'Historical totals'].filter(Boolean).join(' · ')}</small>}</div>
          {owner&&<button className="wx-btn" onClick={()=>send({action:'toggle',id:x.id,enabled:!x.enabled},'Schedule updated.')}>{x.enabled?'Pause':'Resume'}</button>}
        </div>)}</section>}
      <section className="wx-card wx-stack">
        <h3>Run history</h3>
        {state.jobs.map(job=><TaskDetails key={job.id+job.attempts} {...{job,site,view,go}}
          retry={owner?()=>send({action:'retry',id:job.id},'Retry recorded.'):undefined}/>)}
        {!state.jobs.length&&<p>No runs yet. An SEO audit examines the public page without changing it.</p>}
      </section>
      {owner&&<details className="wx-card wx-expand"><summary>External agents & API access</summary>
        <div className="wx-stack">
          <p>Bind a Studio key to one Cloudflare Access service token and this website. Use the minimum permissions needed. No API key can publish.</p>
          <code className="wx-code">{location.origin}/api/v1/sites/{site.id}</code>
          <div className="wx-actions"><a className="wx-btn" href="/openapi.json" download="webxni-studio-api.json">Download OpenAPI 3.1</a>
            <a className="wx-btn" href="/agent-guide.md" download="webxni-agent-guide.md">Download agent guide</a></div>
          {state.keys.map(x=><div key={x.id} className="wx-row"><div className="wx-grow"><strong>{x.label}</strong>
            <small>{x.scopes.join(' · ')}</small><small>{x.lastSeen?'Used '+time(x.lastSeen):'Unused'} · Expires {timestamp(x.expiresAt)}</small></div>
            <span className="wx-tag">{x.expiresAt*1000<=Date.now()?'expired':x.state}</span>
            {x.state!=='revoked'&&<div className="wx-actions">
              {x.expiresAt*1000>Date.now()&&<button className="wx-btn" onClick={()=>send({action:'key',id:x.id,state:x.state==='active'?'paused':'active'},'Key updated.')}>
                {x.state==='active'?'Pause':'Resume'}</button>}
              <button className="wx-btn danger" onClick={()=>{if(confirm('Permanently revoke '+x.label+'?'))void send({action:'key',id:x.id,state:'revoked'},'Key revoked.');}}>Revoke</button>
            </div>}</div>)}
          {token?<div className="wx-inset wx-stack"><strong>Save this key now. It is shown once.</strong><code className="wx-code">{token}</code>
            <button className="wx-btn" onClick={()=>setToken('')}>I saved the key</button></div>:
            <form className="wx-stack" onSubmit={issue}>
              <div className="wx-cols">
                <label className="wx-field">Agent name<input name="label" minLength={2} maxLength={70} required/></label>
                <label className="wx-field">Expires in days<input name="days" type="number" min={1} max={90} defaultValue={14} required/></label></div>
              <label className="wx-field">Access service token Client ID<input name="serviceId" required placeholder="… .access" autoComplete="off"/></label>
              <div className="wx-cols">{scopes.map(k=><label key={k} className="wx-tick"><input type="checkbox" name="scope" value={k}/>{names[k]}</label>)}</div>
              <button className="wx-btn">Issue scoped key</button>
            </form>}
        </div>
      </details>}
    </fieldset>}
  </div>;
}
