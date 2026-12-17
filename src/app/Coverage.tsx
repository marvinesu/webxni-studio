import {useEffect,useState} from 'react';
import type {ConnectionsView,Coverage,LinkHealth,ReleaseGate} from '../shared/coverage';
import {call,errorMessage,time,sourceComparison,type SiteRow} from './live';
import {ClarityImport} from './ClarityImport';
import {Agency} from './Agency';
import {CloudflareMatcher} from './CloudflareMatches';
import {GoogleMatcher} from './GoogleMatches';
import {ChevronIcon} from './icons';

type RecordRow={site:SiteRow;status:Coverage};
const gates:Record<ReleaseGate,[string,string]>={
  inactive:['Paused','settings'],'verify-domain':['Verify domain','settings'],'connect-wp':['Connect WP','connections'],
  'verify-layout':['Check layout','discovery'],'drafts-only':['Drafts only','releases'],'map-target':['Check target','releases'],
  github:['GitHub App','connections'],access:['WP permissions','connections'],preview:['Preview only','releases'],review:['Review required','releases']
};
const health=(h?:LinkHealth)=>!h?'Not linked':h.state==='error'?'Sync error':h.state==='pending'?'Pending':
  h.empty?'No data':h.lastSync&&Date.now()-Date.parse(h.lastSync.replace(' ','T')+'Z')>7*86400000?'Over 7d':'Connected';
const channelIds=['gsc','ga4','clarity','cloudflare'] as const;
const labels=['Search Console','GA4','Clarity','Cloudflare'];
const attention=(x:Coverage)=>Object.values(x.providers).some(h=>h.state!=='connected'||h.empty||health(h)==='Over 7d')
  ||x.runtime==='error'||x.importing==='error'||x.lastJob==='failed'||['failed','invalidated'].includes(x.release||'');
const system=(s:SiteRow)=>s.platform==='wordpress'?'WordPress':s.platform==='preview'?'Preview':s.platform==='parked'?'Parked':s.observed.stack||s.platform||'Unconfirmed';
const editor=(s:SiteRow,x:Coverage)=>!x.studioActive?'Paused':x.adapter==='astro'?'Astro':x.adapter==='static'?'HTML layout':
  x.adapter==='wordpress'?'WordPress':s.platform==='wordpress'?'Link account':'Pending';
const labelFor=(x:Coverage)=>x.providers.openai?.state==='connected'&&x.providers.anthropic?.state==='connected'?'Both models':
  x.providers.openai?.state==='connected'?'OpenAI':x.providers.anthropic?.state==='connected'?'Anthropic':'No model';
const modes:Record<string,[string,(r:RecordRow)=>boolean]>={
  all:['All owned sites',()=>true],
  issues:['Errors or stale data',({status:x})=>attention(x)],
  editing:['Editor available',({status:x})=>!!x.adapter],
  needsWP:['Connect WordPress',({site:s,status:x})=>s.platform==='wordpress'&&!x.adapter],
  edge:['Cloudflare report available',({status:x})=>!!x.edgeAt],
  reports:['Historical reports',({status:x})=>x.historical>0],
  google:['Missing Google data',({status:x})=>['gsc','ga4'].some(p=>health(x.providers[p as 'gsc'|'ga4'])!=='Connected')],
  clarity:['Missing Clarity data',({status:x})=>health(x.providers.clarity)!=='Connected'],
  model:['No AI provider',({status:x})=>labelFor(x)==='No model'],
  agent:['Active schedules',({status:x})=>x.schedules>0],
  intake:['Form imports running',({status:x})=>x.importing==='active'],
  review:['Submissions to review',({status:x})=>x.pendingReview>0],
  host:['Matched to Hostinger',({status:x})=>x.hostinger===true],
  candidates:['Unverified repository source',({site:s})=>!!s.repository&&!s.verifiedSha],
  drafts:['Drafts only',({status:x})=>x.gate==='drafts-only']
};
function download(rows:RecordRow[]){
  const data=[
    ['Name','Business','Domain','Aliases','Platform','Repository','Branch','Deployment','Verified SHA','Deployment checked UTC','Candidate SHA','Sampled pages','Exact HTML matches','Sampled UTC','Comparison receipt SHA-256','Studio state','Renewal UTC',
      'Domain renewal UTC','Registry domain','Registry expiration UTC','Registry checked UTC','Cloudflare captured UTC','Domain verified','Editor','New pages','Publication','Latest release','Discovery','Audit','Pages in Studio',
      ...labels.flatMap(label=>[label,label+' last sync UTC']),'Historical reports','Hostinger match','AI provider','Assistant enabled',
      'Schedules','Active agent keys','Last job','Forms','Calls','Website import','Awaiting review','Live connector'],
    ...rows.map(({site:s,status:x})=>[s.name,s.business,s.domain,s.aliases.join(' '),system(s),s.repository,s.repository?s.branch:'',s.deployment,
      s.verifiedSha,s.deploymentVerifiedAt,s.verifiedSha?'':s.observed.sourceHead,sourceComparison(s)?.attempted,sourceComparison(s)?.exact,
      sourceComparison(s)?.checkedAt,sourceComparison(s)?.receipt,x.studioActive?'active':'paused',s.renewOn,s.dnsRenewOn,s.registryDomain,s.registryExpires,s.registryChecked,x.edgeAt,s.domainVerifiedAt,
      editor(s,x),x.create,gates[x.gate][0],x.release,x.discovery,x.audit,x.pages,...channelIds.flatMap(k=>[health(x.providers[k]),x.providers[k]?.lastSync]),
      x.historical,x.hostinger,labelFor(x),x.agent,x.schedules,x.keys,x.lastJob,x.forms,x.calls,x.importing,x.pendingReview,x.runtime])
  ];
  const csv=data.map(row=>row.map(v=>{
    const value=String(v??'').replace(/[\r\n\t]/g,' ').replace(/"/g,'""');
    return '"'+(/^\s*[=+@-]/.test(value)?"'":"")+value+'"';
  }).join(',')).join('\r\n');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
  link.download='webxni-connections-'+new Date().toISOString().slice(0,10)+'.csv';link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}

type Open=(site:SiteRow,tab:string)=>void;
function Entry({row,open}:{row:RecordRow;open:Open}){
  const [expand,toggle]=useState(false);
  const {site:s,status:x}=row;
  const go=(tab:string)=>open(s,x.studioActive||tab==='runtime'?tab:'settings');
  const [gate,tab]=gates[x.gate];
  const providers=x.providers,sample=sourceComparison(s);
  const details=[
    ['Source',s.repository?s.repository+' · '+s.branch:system(s),'settings'],
    ...(s.repository?[[s.verifiedSha?'Verified commit':'Deployment commit',s.verifiedSha?.slice(0,12)||'Unconfirmed','settings']]:[]),
    ...(sample?[['Build comparison',sample.exact+' of '+sample.attempted+' exact HTML matches','settings']]:[]),
    ['Deployment',s.deployment?(s.deployment+' · '+(s.deploymentVerifiedAt?'Matched':'Pending')):'Unverified','settings'],
    ['Site controls',x.runtime==='missing'?'Not paired':x.runtime==='error'?'Check link':'Paired','runtime'],
    ['Hostinger',x.hostinger===null?'No match confirmed':x.hostinger?'Matched':'No match','connections'],
    ['Discovery',x.discovery?time(x.discovery):'No report','discovery'],
    ['Content',x.pages+' saved · '+(x.create?'New pages enabled':'New pages locked'),'pages'],
    ['Latest audit',x.audit?time(x.audit):'No audit','insights'],
    ['Registry expiration',s.registryExpires||'Check registrar','settings'],
    ['Cloudflare report',x.edgeAt?time(x.edgeAt):'No report','insights'],
    ['Historical reports',x.historical+' imported','insights'],
    ['Form / call sources',(x.forms?'Form linked':'No form')+' · '+(x.calls?'Calls linked':'No calls'),'inbox'],
    ['Website imports',x.importing?x.importing+' · '+x.pendingReview+' awaiting review':'Not configured','inbox'],
    ['Assistant',labelFor(x)+' · '+(x.agent?'Enabled':'Disabled'),'agent'],
    ['Agent access',x.keys+' active keys · '+x.schedules+' schedules','agent'],
    ['Last run',x.lastJob||'No activity','agent'],
    ['Latest release',x.release||'No releases','releases'],
    ...channelIds.map((k,i)=>[labels[i],health(providers[k])+' · '+time(providers[k]?.lastSync??null),'connections'])
  ];
  return <div className="wx-coverage-item">
    <div className="wx-coverage-grid">
      <button className="wc-title" onClick={()=>toggle(!expand)} aria-expanded={expand} aria-controls={'details-'+s.id}>
        <ChevronIcon/><span><strong>{s.name}</strong><small id={'domain-'+s.id}>{s.domain}</small>{x.pendingReview>0&&<small className="wx-error">{x.pendingReview} submissions to review</small>}</span></button>
      <button aria-describedby={'domain-'+s.id} onClick={()=>go(x.adapter?'pages':s.platform==='wordpress'?'connections':'discovery')}><small>Editor</small>{editor(s,x)}</button>
      {channelIds.map((k,i)=>{
        const snapshot=!providers[k]&&(k==='cloudflare'?x.edgeAt:k==='clarity'?x.clarityAt:null);
        const status=snapshot?'Snapshot':health(providers[k]);
        return <button key={k} className="wc-service" aria-describedby={'domain-'+s.id} title={labels[i]+' · '+time(snapshot||providers[k]?.lastSync||null)}
          onClick={()=>go(snapshot||providers[k]?.state==='connected'?'insights':'connections')}>
          <small>{labels[i]}</small><span className={'wc-indicator '+(snapshot?'snapshot':status==='Connected'?'good':status!=='Not linked'?'warn':'')}/>{status}
        </button>;
      })}
      <button aria-describedby={'domain-'+s.id} onClick={()=>go('agent')}><small>Assistant</small>{x.agent?'Enabled':labelFor(x)==='No model'?'Off':'Configured'}</button>
      <button aria-describedby={'domain-'+s.id} onClick={()=>go(tab)}><small>Publication</small><span className={'wx-tag '+(x.gate==='review'?'good':'')}>{gate}</span></button>
    </div>
    <div className="wx-coverage-details" id={'details-'+s.id} hidden={!expand}>
      {expand&&details.map(([key,value,to])=><button key={key} onClick={()=>go(to)}><small>{key}</small><strong>{value}</strong></button>)}
    </div>
  </div>;
}
export function CoverageView({sites,back,open}:{sites:SiteRow[];back:()=>void;open:Open}){
  const [data,setData]=useState<ConnectionsView>();
  const [error,setError]=useState(''),[search,setSearch]=useState(''),[mode,setMode]=useState('all'),[seq,reload]=useState(0);
  useEffect(()=>{
    const stop=new AbortController();setError('');
    call<ConnectionsView>('/api/portfolio?view=coverage',undefined,stop.signal).then(setData)
      .catch(e=>{if(!stop.signal.aborted)setError(errorMessage(e));});
    return ()=>stop.abort();
  },[seq]);
  const byId=new Map(sites.map(s=>[s.id,s]));
  const rows=(data?.sites??[]).flatMap(status=>{const site=byId.get(status.id);return site?[{site,status}]:[];});
  const first=rows.find(r=>r.status.studioActive&&r.status.adapter==='astro')?.site||rows.find(r=>r.status.studioActive)?.site;
  const visible=rows.filter(r=>modes[mode][1](r)&&[r.site.name,r.site.domain,r.site.business,r.site.repository,...r.site.aliases]
    .join(' ').toLowerCase().includes(search.toLowerCase().trim()));
  const stats=[
    ['Editor available',rows.filter(modes.editing[1]).length,'editing'],
    ['Reports imported',rows.filter(modes.reports[1]).length,'reports'],
    ['Active schedules',rows.filter(modes.agent[1]).length,'agent'],
    ['Errors or stale data',rows.filter(modes.issues[1]).length,'issues']
  ] as const;
  return <div className="wx wx-stack">
    <div className="wx-line wc-top"><button className="wx-btn" onClick={back}>← All websites</button>
      <div className="wx-actions"><button className="wx-btn" onClick={()=>reload(n=>n+1)}>Refresh</button>
        <button className="wx-btn" disabled={!visible.length} onClick={()=>download(visible)}>Export CSV</button>
        {first&&<button className="wx-btn primary" onClick={()=>location.assign('/?setup=1&site='+first.id)}>Set up services</button>}</div></div>
    <div className="wx-pagehead"><h1>Connections by website</h1>
      <p>Open a site name for details. Select any status to see the data or complete setup.</p></div>
    {error?<div role="alert" className="wx-feedback error">{error}</div>:!data?<p role="status">Reading saved connections…</p>:<>
      <div className="wx-stats wc-stats">{stats.map(([title,count,filter])=><div key={filter}>
        <button onClick={()=>setMode(mode===filter?'all':filter)} aria-pressed={mode===filter}><small>{title}</small><strong>{count} <small>of {rows.length} sites</small></strong></button>
      </div>)}</div>
      <div className="wx-card wc-setup">
        <strong>{data.production?'Production':'Preview'} setup</strong>
        {data.setup&&<><span>Google client · {data.setup.google?'Saved':'Missing'}</span>
          <span>GitHub App · {data.setup.github?'Saved':'Missing'}</span><span>Hostinger · {data.setup.hostinger?'Saved':'Missing'}</span></>}
        <span>Google consent · {data.googleConsent?'Granted':'Pending'}</span>
      </div>
      {data.setup&&<Agency refresh={()=>reload(n=>n+1)}/>}
      {data.setup&&<ClarityImport refresh={()=>reload(n=>n+1)}/>}
      {data.googleConsent&&<GoogleMatcher sites={rows.map(r=>r.site)} reload={()=>reload(n=>n+1)}/>}
      {data.setup&&<CloudflareMatcher sites={rows.map(r=>r.site)} reload={()=>reload(n=>n+1)}/>}
      <div className="wx-card wx-directory">
        <div className="wx-filters">
          <input value={search} type="search" aria-label="Search connections" placeholder="Find a business, domain or repository" onChange={e=>setSearch(e.target.value)}/>
          <select value={mode} onChange={e=>setMode(e.target.value)} aria-label="Filter connections">
            {Object.entries(modes).map(([key,[label]])=><option value={key} key={key}>{label}</option>)}</select>
          <small role="status">{visible.length} of {rows.length} sites</small>
        </div>
        <div className="wx-coverage-grid wx-dir-head">{['Website','Editor',...labels,'Assistant','Publication'].map(s=><span key={s}>{s}</span>)}</div>
        {visible.map(r=><Entry key={r.site.id} row={r} open={open}/>)}
        {!visible.length&&<div className="wx-empty"><strong>No sites match this filter</strong></div>}
      </div>
      <p>Only owned sites are listed. Gaps include missing access, empty results and reports older than seven days. Imported reports are separate from live connections. Every release still requires approval.</p>
    </>}
  </div>;
}
