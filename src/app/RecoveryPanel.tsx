import {useEffect,useRef,useState} from 'react';
import {githubSource,type Recovery,type SavedTree} from '../shared/recovery';
import {endpoint,errorMessage,time,within,type SiteRow} from './live';

export const canRecover=(site:SiteRow)=>site.platform==='repository'&&site.adapter==='static-html'&&
  !!site.repositoryVerifiedAt&&!!site.verifiedSha&&githubSource(site.repository,site.verifiedSha);
const size=(n:number)=>n>=1000000?(n/1000000).toFixed(2)+' MB':Math.ceil(n/1000)+' KB';
const title=(path:string)=>path==='index.html'?'Homepage':path==='404.html'?'404 page':path.replace(/\/index\.html$/,'/');

function SavedPreview({site,archive,close}:{site:SiteRow;archive:SavedTree;close:()=>void}){
  const [page,setPage]=useState('index.html');
  const [showDialogs,setShowDialogs]=useState(false);
  const [html,setHtml]=useState(''),[error,setError]=useState(''),[mobile,setMobile]=useState(false);
  const container=useRef<HTMLDivElement>(null);
  const [width,setWidth]=useState(0);
  const overlays=/(?:\b(?:popup-overlay|modal-overlay)\b|aria-modal="true"|role="dialog"|<dialog\b)/i.test(html);
  const display=overlays&&!showDialogs?html.replace('</head>',
    '<style>.popup-overlay,.modal-overlay,[aria-modal="true"],dialog,[role="dialog"]{display:none!important}</style></head>'):html;
  const target=mobile?390:1280;
  const scale=Math.min(1,width/target);
  useEffect(()=>{
    const box=container.current!;
    const size=new ResizeObserver(()=>setWidth(box.clientWidth));
    size.observe(box);
    return ()=>size.disconnect();
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    setError('');setHtml('');
    const query=new URLSearchParams({view:'preview',page,hash:archive.hash});
    within<{html:string}>(site,'recovery?'+query,undefined,controller.signal).then(data=>{
      if(!controller.signal.aborted)setHtml(data.html);
    }).catch(e=>{if(!controller.signal.aborted)setError(errorMessage(e));});
    return ()=>controller.abort();
  },[page,archive.hash,site.id]);
  return <div className="wx-inset wx-stack">
    <div className="wx-line"><strong>Private preview</strong>
      <button className="wx-btn" onClick={close}>Close preview</button></div>
    <div className="wx-filters">
      <select aria-label="Saved page" value={page} onChange={e=>{setPage(e.target.value);setShowDialogs(false);}}>
        {archive.files.filter(f=>f.path.endsWith('.html')).map(f=>
          <option value={f.path} key={f.path}>{title(f.path)}</option>)}
      </select>
      <div className="wx-actions">{['Desktop','Mobile'].map((view,i)=>
        <button className={'wx-btn '+(!!i===mobile?'primary':'')} aria-pressed={!!i===mobile} key={view}
          onClick={()=>setMobile(!!i)}>{view}</button>)}</div>
    </div>
    {overlays&&<button className="wx-btn" aria-pressed={showDialogs} onClick={()=>setShowDialogs(v=>!v)}>
      {showDialogs?'Hide page popups':'Show page popups'}</button>}
    <small>From the saved ZIP · {target} px. Scripts, forms and external requests are disabled. Some interactive elements may look different.</small>
    <div className="wx-recovered" ref={container}>
      {error?<p role="alert">{error}</p>:!html?<p role="status">Checking saved files…</p>:!!width&&
        <div style={{width:target*scale,height:Math.round((mobile?844:900)*scale)}}>
          <iframe title="Saved website preview" sandbox="" referrerPolicy="no-referrer" srcDoc={display}
            style={{width:target,height:mobile?844:900,transform:'scale('+scale+')'}}/>
        </div>}
    </div>
  </div>;
}

export function RecoveryPanel({site,refresh}:{site:SiteRow;refresh:()=>void}){
  const [model,setModel]=useState<Recovery>();
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[seq,bump]=useState(0);
  const [confirm,setConfirm]=useState(''),[dialog,setDialog]=useState(false),[preview,setPreview]=useState(false);
  const [done,setDone]=useState(false);
  const deleted=site.state==='deleted';
  useEffect(()=>{
    const controller=new AbortController();
    setError('');
    within<Recovery>(site,'recovery',undefined,controller.signal).then(data=>{
      if(!controller.signal.aborted)setModel(data);
    }).catch(e=>{if(!controller.signal.aborted)setError(errorMessage(e));});
    return ()=>controller.abort();
  },[site.id,site.verifiedSha,seq]);
  const archive=model?.archive;
  const github='https://github.com/'+site.repository+'/tree/'+site.verifiedSha+'/public';
  async function run(action:'prepare'|'restore'){
    if(!model||busy||done)return;
    const identity={action,sha:model.sha,cycle:model.cycle};
    setError('');setBusy(true);
    try{
      if(action==='prepare')setModel(await within<Recovery>(site,'recovery',identity));
      else if(archive){
        await within(site,'recovery',{...identity,hash:archive.hash,confirmDomain:confirm});
        setDone(true);setDialog(false);refresh();
      }
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  return <section className="wx-card wx-stack wx-recovery" aria-label="GitHub recovery">
    <div className="wx-line"><h2>{deleted?'GitHub recovery':'Saved GitHub version'}</h2>
      {deleted?<span className="wx-tag bad">Deleted{site.deletedAt?' · '+time(site.deletedAt):''}</span>:
        archive?.restoredAt?<span className="wx-tag good">Restored · {time(archive.restoredAt)}</span>:null}</div>
    <div className="wx-stack">
      <div className="wx-line"><div className="wx-grow"><strong>{site.repository}</strong>
        <small>{site.branch} · {site.verifiedSha!.slice(0,12)}</small></div>
        <a className="wx-btn" href={github} target="_blank" rel="noopener noreferrer">View on GitHub</a></div>
      {!model&&!error&&<p role="status">Checking the saved version…</p>}
      {model&&!archive&&deleted&&<>
        <p>Check the verified public GitHub commit and save its public folder privately. Studio checks each file and the homepage domain. Supports up to 36 static files and 4 MB.</p>
        <button className="wx-btn primary" disabled={busy} onClick={()=>void run('prepare')}>{busy?'Checking GitHub…':'Prepare GitHub recovery'}</button>
      </>}
      {archive&&<>
        <div className="wx-facts">
          <div><small>Saved files</small><strong>{archive.files.length} files · {size(archive.bytes)}</strong></div>
          <div><small>Pages and images</small><strong>{archive.files.filter(f=>f.path.endsWith('.html')).length} HTML · {
            archive.files.filter(f=>/\.(?:png|jpe?g|gif|webp)$/i.test(f.path)).length} images</strong></div>
          <div><small>Verified and saved</small><strong>{time(archive.preparedAt)}</strong></div>
        </div>
        <div className="wx-actions">
          {deleted&&!dialog&&!done&&<button className="wx-btn primary" onClick={()=>{setConfirm('');setError('');setDialog(true);}}>Restore from GitHub</button>}
          <button className="wx-btn" onClick={()=>setPreview(v=>!v)}>{preview?'Hide saved site':'Preview saved site'}</button>
          <a className="wx-btn" download href={endpoint(site,'recovery?view=zip&hash='+archive.hash)}>Download ZIP</a>
        </div>
        {deleted&&!done&&<p>Recovery keeps the site paused in Studio. Hosting, DNS and existing page drafts stay unchanged.</p>}
        {dialog&&<div className="wx-inset wx-stack">
          <strong>Restore {site.domain} from commit {archive.sha.slice(0,12)}</strong>
          <p>Studio will verify all {archive.files.length} files, attach the saved version to this record and return it to your directory. Verify the domain again before discovery. Reconnect services separately. Publishing requires another approval.</p>
          <label className="wx-field">Type {site.domain} to confirm<input autoComplete="off" autoCapitalize="none" spellCheck={false} value={confirm}
            onChange={e=>setConfirm(e.target.value)}/></label>
          <div className="wx-actions">
            <button className="wx-btn primary" disabled={busy||confirm!==site.domain} onClick={()=>void run('restore')}>{busy?'Checking files…':'Restore as paused'}</button>
            <button className="wx-btn" disabled={busy} onClick={()=>setDialog(false)}>Cancel</button>
          </div>
        </div>}
        {done&&<p role="status">The saved version was restored. Studio is paused.</p>}
        {preview&&<SavedPreview site={site} archive={archive} close={()=>setPreview(false)}/>}
        <details className="wx-inset wx-expand">
          <summary>Files and checksums</summary>
          <div className="wx-stack">
            <div>Commit <code>{archive.sha}</code></div><div>Public tree <code>{archive.tree}</code></div>
            <div>ZIP SHA-256 <code>{archive.hash}</code></div>
            {archive.files.map(f=><div key={f.path}><strong>{f.path}</strong> · {f.bytes.toLocaleString()} bytes<code>{f.sha256}</code></div>)}
          </div>
        </details>
      </>}
    </div>
    {error&&<div className="wx-feedback error" role="alert">{error}
      <button className="wx-btn" disabled={busy} onClick={()=>{setDialog(false);setPreview(false);setModel(undefined);bump(n=>n+1);}}>Reload version</button></div>}
  </section>;
}
