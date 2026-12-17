import {useEffect,useState,type RefObject} from 'react';
import type {Directory,EditorState,Proposed} from '../shared/documents';
import type {DiscoveredMedia,SiteOnboardingDiscovery} from '../shared/types';
import {api} from './api';
import {errorMessage,within,time,call,type SiteRow} from './live';
import {ChevronIcon,ExternalIcon,GlobeIcon} from './icons';
import {ElementorDrafts} from './ElementorDrafts';
import {Input} from './Blocks';

type Props={site:SiteRow;leaveGuard:RefObject<(()=>boolean)|null>;edit:boolean;owner:boolean;review:boolean;directory:Directory;open:(x:EditorState)=>void;scan?:boolean;go:(tab:string)=>void};
type WPItem={id:number;title:string;url:string;status:string;builder?:boolean};
export function Pages({site,leaveGuard,edit,owner,review,directory,open,scan=false,go}:Props){
  const [report,setReport]=useState<SiteOnboardingDiscovery|null>(null);
  const [newPage,setNew]=useState(false);
  const [path,setPath]=useState('/'),[custom,setCustom]=useState(false);
  const [title,setTitle]=useState('');
  const [filter,setFilter]=useState('');
  const [error,setError]=useState(''),[message,setMessage]=useState('');
  const [working,setWorking]=useState('');
  const [proposal,setProposal]=useState<{data:Proposed;selector:object}|null>(null);
  const [selection,setSelection]=useState<DiscoveredMedia|null>(null),[alt,setAlt]=useState('');
  const [kind,setKind]=useState('pages'),[batch,setBatch]=useState(1),[wordpress,setWordpress]=useState<{items:WPItem[];more:boolean}|null>(null);
  const [selectedBuilder,setBuilder]=useState<{page:number}>();
  const wp=directory.adapter==='wordpress';
  const canEdit=edit&&!!directory.adapter;
  const canCreate=canEdit&&(directory.adapter!=='static'||!!directory.layout?.canCreate);
  const canProbe=edit&&!!site.authorized&&site.platform==='repository'&&directory.adapter!=='astro';
  const probe=()=>void run('Checking layout compatibility',async()=>{
    const result=await within<Directory>(site,'editor',{action:'check-layout'});
    if(result.adapter==='static')window.location.reload();
  });
  useEffect(()=>{
    let alive=true;
    within<{discovery:SiteOnboardingDiscovery}>(site,'discovery').then(x=>{if(alive)setReport(x.discovery);}).catch(e=>{if(alive)setError(errorMessage(e));});
    return ()=>{alive=false;};
  },[site.id]);
  async function run(name:string,work:()=>Promise<void>){
    setError('');setMessage('');setWorking(name);
    try{await work();}catch(e){setError(errorMessage(e));}finally{setWorking('');}
  }
  function discover(){
    void run('Scanning public pages',async()=>{
      const {discovery}=await api.discoverWebsite(site.businessId,site.id);
      setReport(discovery);setSelection(null);
    });
  }
  function inspect(selector:object){
    void run('Reading the current source',async()=>{
      const data=await within<Proposed>(site,'editor',{action:'inspect',...selector});
      setProposal({data,selector});
    });
  }
  function prepare(opts:object){
    void run('Preparing the editor',async()=>{const result=await within<EditorState>(site,'editor',opts);setProposal(null);setNew(false);open(result);});
  }
  function inspectWordPress(number:number){
    void run('Reading WordPress',async()=>{
      const result=await within<{items:WPItem[];more:boolean}>(site,'wordpress?type='+kind+'&page='+number);
      setWordpress(result);setBatch(number);
    });
  }
  function importFile(){
    if(!selection)return;
    void run('Reviewing the original file',async()=>{
      const result=await call<{duplicate:boolean}>('/api/businesses/'+site.businessId+'/websites/'+site.id+'/onboarding/media-import',
        {sourceUrl:selection.url,altText:alt});
      setSelection(null);setMessage(result.duplicate?'The same file is already in the library.':'Imported to the project library.');
    });
  }
  function view(doc:string){
    void run('Opening the page',async()=>open(await within<EditorState>(site,'editor?doc='+doc)));
  }
  const byPath=(p:string)=>directory.documents.find(d=>d.path===p);
  const disabled=!!working;
  const matches=(...values:(string|null)[])=>values.join(' ').toLowerCase().includes(filter.toLowerCase());
  const feedback=(working||message||error)&&<div role="status" className={'wx-feedback '+(error?'error':'')}>{error||working||message}</div>;
  const unsupported=!directory.adapter&&<div className="wx-note">
    <span>{site.platform==='wordpress'?'Connect the WordPress editor to import content.':'Editing stays locked until the site adapter has been verified. You can still review discovery results on verified domains.'}</span>
    {site.platform==='wordpress'&&<button className="wx-btn" onClick={()=>go('connections')}>Connections</button>}
    {canProbe&&<button className="wx-btn" onClick={probe}>Check layout</button>}</div>;
  return <div className="wx wx-stack">
    {!proposal&&!selection&&feedback}
    {!scan&&<>
      <div className="wx-line"><div><h2>Pages</h2><p>Start from a verified page or create a new draft.</p></div>
        <div className="wx-actions">
          {canCreate&&<button className="wx-btn" onClick={()=>{setNew(true);setCustom(false);setPath('/');setTitle('');}}>New page</button>}
          <button className="wx-btn primary" onClick={()=>go('discovery')}>Discover content</button></div></div>
      {unsupported}
      {site.platform==='wordpress'&&!!site.authorized&&<div className="wx-inset wx-line">
        <div className="wx-grow"><strong>Public WordPress posts</strong>
          <p>Review sample content, repeated articles and links before connecting an editor.</p></div>
        <a className="wx-btn" href={'/?site='+encodeURIComponent(site.id)+'&tab=insights#wordpress-posts'}>Review public posts</a>
      </div>}
      {site.platform==='wordpress'&&!!site.authorized&&(edit||review)&&<ElementorDrafts key={site.id} leaveGuard={leaveGuard}
        site={site} edit={edit} owner={owner} review={review} connected={wp} selected={selectedBuilder}/>}
      {directory.adapter==='static'&&directory.layout&&<details className="wx-inset wx-expand">
        <summary>Page editing available · Drafts and previews</summary>
        <p>Homepage checked {time(directory.layout.checked)}. Each page is checked again before import. Owners can prepare test files from an accepted revision and the matching original HTML. Publication requires a separate, reviewed repository adapter.</p>
        <p>{directory.layout.fields} text groups · {directory.layout.links} menu links{directory.layout.hero?' · Feature image':''}</p>
        {canProbe&&<button className="wx-btn" disabled={disabled} onClick={probe}>Recheck layout</button>}
      </details>}
      {canCreate&&newPage&&<form className="wx-card wx-stack" onSubmit={e=>{e.preventDefault();prepare({action:'create',title,path,kind:'new'});}}>
        <h3>Create a page</h3><div className="wx-cols">
        <Input label="Page title" value={title} onChange={v=>{setTitle(v);if(!custom)setPath('/'+v.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/-$/,'')+'/');}}/>
        <Input label="New page path" value={path} placeholder="/new-page/" onChange={v=>{setCustom(!!v);setPath(v);}}/></div>
        <div className="wx-actions"><button className="wx-btn primary" disabled={disabled||!title.trim()||path==='/'}>Create draft page</button>
        <button type="button" className="wx-btn" onClick={()=>setNew(false)}>Cancel</button></div></form>}
      {canEdit&&wp&&<div className="wx-card wx-stack">
        <div className="wx-line"><h3>WordPress content</h3><div className="wx-actions">
          <select aria-label="WordPress content type" value={kind} onChange={e=>{setKind(e.target.value);setWordpress(null);}}>
            <option value="pages">Pages</option><option value="posts">Posts</option></select>
          <button className="wx-btn" disabled={disabled} onClick={()=>inspectWordPress(1)}>Read WordPress</button>
        </div></div>
        {wordpress?.items.map(x=><div className="wx-row" key={x.id}><div className="wx-grow"><strong>{x.title}</strong><small>{x.url} · {x.status}</small></div>
          {x.builder?(x.status==='publish'&&kind==='pages'?
            <button className="wx-btn" onClick={()=>setBuilder({page:x.id})}>Open Elementor widgets</button>:
            <span className="wx-tag">Use the native editor</span>):
            <button className="wx-btn" onClick={()=>inspect({wp:{type:kind,postId:x.id}})}>Review import</button>}</div>)}
        {wordpress&&<div className="wx-actions"><button className="wx-btn" disabled={batch<2} onClick={()=>inspectWordPress(batch-1)}>Previous</button>
          <span>Page {batch}</span><button disabled={!wordpress.more} className="wx-btn" onClick={()=>inspectWordPress(batch+1)}>Next</button></div>}
      </div>}
      {directory.documents.length>0?<div className="wx-card">
        {directory.documents.length>5&&<input type="search" placeholder="Find a page" value={filter} onChange={e=>setFilter(e.target.value)}/>}
        {directory.documents.filter(d=>matches(d.path,d.title)).map(d=><div className="wx-row" key={d.id}>
          <span className="wx-emblem"><GlobeIcon/></span><div className="wx-grow"><strong>{d.title}</strong>
            <small>{d.path} · {time(d.updated)}</small></div><span className="wx-tag">{d.state||'Imported'}</span>
          <button className="wx-btn" disabled={disabled} onClick={()=>view(d.id)}>{edit?'Open editor':'Review page'}<ChevronIcon/></button>
        </div>)}
      </div>:<div className="wx-empty"><GlobeIcon/><strong>No pages imported yet</strong><p>Discover public content to choose the pages you want in Studio.</p>
        {canEdit&&!wp&&<button className="wx-btn primary" disabled={disabled} onClick={()=>inspect({path:'/'})}>Review homepage</button>}
      </div>}
      {canEdit&&!wp&&<form className="wx-card wx-stack" onSubmit={e=>{e.preventDefault();inspect({path});}}>
        <h3>Import a specific page</h3>
        <div className="wx-filters"><input aria-label="Existing page path" value={path} onChange={e=>setPath(e.target.value)}/>
          <button className="wx-btn" disabled={disabled}>Inspect path</button></div>
      </form>}
    </>}
    {scan&&<>
      <div className="wx-line"><div><h2>Discover existing content</h2><p>Read public pages, sitemaps and media on {site.domain}.</p></div>
        <button className="wx-btn primary" onClick={discover} disabled={!site.authorized||disabled}>{report?'Scan again':'Run discovery'}</button></div>
      {!site.authorized&&<div className="wx-note">Verify the domain in Settings before scanning it.</div>}
      {unsupported}
      {report&&<>
        <div className="wx-stats">{[[report.pages.length,'Discovered pages'],[report.media.length,'Media candidates'],[report.sitemapUrls.length,'Sitemaps'],[report.homepageStatus??'—','Homepage HTTP']].map(([n,t])=>
          <div key={t}><small>{t}</small><strong>{n}</strong></div>)}</div>
        <div className="wx-line"><small>{report.state} · {time(report.checkedAt)} · Content sampled from up to five pages</small></div>
        {report.errors.length>0&&<p className="wx-error">{report.errors.join(' · ')}</p>}
        <input type="search" aria-label="Filter discovered content" placeholder="Find a title, path or file" value={filter} onChange={e=>setFilter(e.target.value)}/>
        <div className="wx-card"><h3>Pages</h3><div className="wx-scroll">
          {report.pages.filter(p=>matches(p.path,p.title)).map(p=><div className="wx-row" key={p.url}><div className="wx-grow">
            <a target="_blank" href={p.url} rel="noreferrer">{p.title||p.path} <ExternalIcon/></a>
            <small>{p.path} · {p.source}</small>{p.metaDescription&&<small>{p.metaDescription}</small>}</div>
            {byPath(p.path)?<button className="wx-btn" onClick={()=>view(byPath(p.path)!.id)}>Open</button>:canEdit&&!wp&&
              <button className="wx-btn" disabled={disabled} onClick={()=>inspect({path:p.path})}>Inspect</button>}
          </div>)}
        </div></div>
        <div className="wx-card"><h3>Media</h3><div className="wx-scroll">
          {report.media.filter(m=>matches(m.url,m.altText)).map(m=><div className="wx-row" key={m.url}>
            <div className="wx-grow"><a href={m.url} target="_blank" rel="noreferrer">{m.altText||m.url.split('/').pop()||'Media file'} <ExternalIcon/></a>
              <small>{m.kind||'image'} · {m.sourcePage}</small></div>
            {edit&&m.sameHost?<button className="wx-btn" disabled={disabled} onClick={()=>{setError('');setSelection(m);setAlt(m.altText);}}>Review file</button>:!m.sameHost&&<span className="wx-tag">External</span>}
          </div>)}
        </div></div>
      </>}
    </>}
    {selection&&<div className="wx-shade"><div className="wx-pop wx-stack" role="dialog" aria-label="Review media">
      <h2>Review media import</h2>{feedback}<a href={selection.url} target="_blank" rel="noreferrer">{selection.url}</a>
      <p>Discovered on {selection.sourcePage}. Only import files that this business is authorized to use.</p>
      <Input label="Media description" value={alt} onChange={setAlt} limit={240}/>
      <div className="wx-actions"><button className="wx-btn primary" disabled={disabled||(!alt.trim()&&selection.kind!=='video')} onClick={importFile}>Approve import to library</button>
        <button className="wx-btn" onClick={()=>setSelection(null)}>Cancel</button></div>
    </div></div>}
    {proposal&&<div className="wx-shade"><div className="wx-pop wx-stack" role="dialog" aria-label="Review page import">
      <h2>Review page import</h2>{feedback}<a href={proposal.data.url} target="_blank" rel="noreferrer">{proposal.data.url}</a>
      <strong>{proposal.data.page.title}</strong><p>{proposal.data.page.description}</p>
      <h3>{proposal.data.page.headline}</h3><p>{proposal.data.page.intro}</p>
      <p>{proposal.data.page.sections.length} sections · {proposal.data.page.navigation.length} navigation links · {proposal.data.adapter}</p>
      <small>Source hash</small><code className="wx-code">{proposal.data.sourceHash}</code>
      <details className="wx-inset"><summary>Review all fields</summary><pre className="wx-code">{JSON.stringify(proposal.data.page,null,2)}</pre></details>
      <div className="wx-actions"><button className="wx-btn primary" disabled={disabled} onClick={()=>prepare({action:'import',...proposal.selector,sourceHash:proposal.data.sourceHash})}>Approve and import page</button>
        <button className="wx-btn" onClick={()=>setProposal(null)}>Cancel</button></div>
    </div></div>}
  </div>;
}
