import {useEffect,useState} from 'react';
import type {WorkProps} from './Assistant';
import {time,within,errorMessage,type SiteRow} from './live';
import type {BuildView,ReleaseInfo,ReleaseList} from '../shared/releases';
import type {EditorDoc,EditorState} from '../shared/documents';
import {Preview,Diff} from './Editor';
import {ExternalIcon,CloseIcon} from './icons';

type Props=Pick<WorkProps,'site'|'directory'|'owner'|'view'|'go'>&{selected?:string};
const labels:Record<string,string>={ready:'Awaiting review',opened:'Checks requested',approved:'Approved',merging:'Publication requested',
  deploying:'Deploying',live:'Verified live',invalidated:'Out of date',abandoned:'Withdrawn',preparing:'Preparing',failed:'Failed'};
const actionLabel={wordpress:'Create WordPress draft',prepare:'Create pull request',approve:'Approve this build',withdraw:'Withdraw from Studio',publish:'Publish now'};
type Action=keyof typeof actionLabel;
const chip=(r:ReleaseInfo)=>'wx-tag '+(['approved','live'].includes(r.state)?'good':['failed','invalidated'].includes(r.state)?'bad':'warn');
type Dialog={type:Action;record?:ReleaseInfo;document?:EditorState;proof?:string};
function RecordLinks({r}:{r:ReleaseInfo}){
  const repo='https://github.com/'+r.repository;
  return <div className="wx-actions">
    {r.wordpress&&<a href={r.wordpress.preview} target="_blank" rel="noreferrer">WordPress draft #{r.wordpress.draft} <ExternalIcon/></a>}
    {r.pr&&r.repository&&<a href={repo+'/pull/'+r.pr} target="_blank" rel="noreferrer">PR #{r.pr} <ExternalIcon/></a>}
    {r.run&&<a href={repo+'/actions/runs/'+r.run} target="_blank" rel="noreferrer">Build run <ExternalIcon/></a>}
    {r.head&&r.repository&&<a href={repo+'/commit/'+r.head} target="_blank" rel="noreferrer">{r.head.slice(0,12)}</a>}
  </div>;
}
function Confirmation({item,site,busy,error,close,send}:{item:Dialog;site:SiteRow;busy:boolean;error:string;close:()=>void;send:(op:object)=>void}){
  const {type,document:d,record:r,proof}=item;
  const wp=type==='wordpress'||r?.kind==='wordpress';
  const [domain,setDomain]=useState(''),[confirmed,setConfirmed]=useState(false);
  return <div className="wx-shade"><section className="wx-pop wx-stack" role="dialog" aria-modal="true" aria-label={actionLabel[type]}>
    <div className="wx-line"><h2>{actionLabel[type]}</h2><button className="wx-btn" disabled={busy} onClick={close}>Cancel</button></div>
    <strong>{site.domain}{d?.doc.path||r?.wordpress?.path||r?.path}</strong>
    {r?.wordpress&&r.wordpress.path!==r.path&&<p className="wx-note">WordPress uses this permalink for the Studio article {r.path}. Confirm the public URL shown above.</p>}
    {(type==='prepare'||type==='wordpress')&&d&&<>
      {wp?<p>Studio will create a separate draft in WordPress. <strong>Photos and videos sent to WordPress can become public immediately.</strong> The original page stays unchanged until publication.</p>:
      <p>Studio will copy the accepted page and its referenced media to a branch of <strong>{site.repository}</strong>. Files in a public repository are public as soon as the branch is created, even before publication.</p>}
      <code className="wx-code">{d.revision?.hash}</code>
      <details className="wx-inset wx-expand" open><summary>Accepted changes</summary><div className="wx-scroll"><Diff rows={d.changes}/></div></details>
    </>}
    {r&&<><RecordLinks r={r}/><code className="wx-code">{r.head}</code></>}
    {type==='withdraw'&&<p>Withdraw this review and approval in Studio. {wp?'The WordPress draft and any uploaded files stay in WordPress.':'The repository branch, pull request, files and previously published site stay intact.'}</p>}
    {type==='approve'&&<p>This approval covers only the displayed {wp?'WordPress draft and source version':'commit and artifact'}. Publication is a separate step. Approval expires in 24 hours.</p>}
    {type==='publish'&&<p className="wx-error">{wp?'This will publish the approved content on WordPress immediately. Avoid editing the post in WordPress during this step.':<>This will merge the reviewed pull request into {site.branch}. Cloudflare can update the public site immediately.</>}</p>}
    <label className="wx-field">Type {site.domain} to confirm<input autoComplete="off" value={domain} onChange={e=>setDomain(e.target.value)}/></label>
    <label className="wx-tick"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
      <span className="wx-grow">{type==='wordpress'?'I authorize this draft and public sharing of the media it references.':type==='prepare'?'I authorize sharing this revision and its files with the repository.':
        type==='approve'?(wp?'I reviewed this exact draft and its display in WordPress.':'I reviewed the exact compiled preview and checks.'):type==='publish'?'I authorize this change on the public website.':'Withdraw this release.'}</span>
    </label>
    {error&&<div className="wx-error" role="alert">{error}</div>}
    <button className={'wx-btn '+(type==='withdraw'?'danger':'primary')} disabled={!confirmed||domain!==site.domain||busy}
      onClick={()=>send({action:type,confirmDomain:domain,...(type==='prepare'||type==='wordpress'?{...(wp?{publicMedia:true}:{}),doc:d!.doc.id,revision:d!.revision!.id,hash:d!.revision!.hash,shareFiles:true}:
        type==='withdraw'?{release:r!.id}:{release:r!.id,sha:r!.head,digest:r!.digest,confirmPath:r!.wordpress?.path,...(type==='approve'?{proof}:{publishNow:true})})})}>
      {busy?'Working…':actionLabel[type]}</button>
  </section></div>;
}
export function Releases({site,directory,owner,view,go,selected}:Props){
  const [result,setResult]=useState<ReleaseList>();
  const [error,setError]=useState(''),[message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [staged,setStaged]=useState<Dialog>();
  const [build,setBuild]=useState<{row:ReleaseInfo;data:BuildView}>();
  const [mobile,setMobile]=useState(false);
  async function reload(){
    const data=await within<ReleaseList>(site,'release');setResult(data);
  }
  useEffect(()=>{void reload().catch(e=>setError(errorMessage(e)));},[site.id]);
  async function run(op:object,msg:string){
    setBusy(true);setError('');setMessage('');
    try{await within(site,'release',op);setStaged(undefined);setBuild(undefined);setMessage(msg);await reload();}
    catch(e){setError(errorMessage(e));await reload().catch(()=>{});}
    finally{setBusy(false);}
  }
  async function preview(row:ReleaseInfo){
    setBusy(true);setError('');setMessage('');
    try{
      const data=owner?await within<BuildView>(site,'release',{action:'preview',release:row.id}):
        await within<BuildView>(site,'release?preview='+row.id);
      if(data.head!==row.head||data.digest!==row.digest)throw Error('The build changed. Reload releases.');
      setMobile(window.innerWidth<700);setBuild({row,data});
    }catch(e){setError(errorMessage(e));}
    finally{setBusy(false);}
  }
  async function stage(doc:EditorDoc){
    setBusy(true);setError('');setMessage('');
    try{
      const d=await within<EditorState>(site,'editor?doc='+doc.id);
      if(!d.revision||d.revision.state!=='accepted'||d.revision.id!==doc.head)throw Error('This page changed. Reopen Pages before proceeding.');
      setStaged({type:d.doc.adapter==='wordpress'?'wordpress':'prepare',document:d});
    }catch(e){setError(errorMessage(e));}
    finally{setBusy(false);}
  }
  const queue=directory.documents.filter(x=>x.state==='accepted'&&!result?.entries.some(r=>r.doc===x.id&&['preparing','opened','ready','approved','merging','deploying'].includes(r.state)));
  const adapter=result?.adapter==='astro';
  const git=owner&&result?.app&&result.targetVerified;
  const wp=owner&&result?.wordpress&&result.targetVerified;
  const enabled=!!(git||wp);
  const publishable=(r:ReleaseInfo)=>r.kind==='wordpress'?
    wp&&r.wordpress?.canPublish&&(r.wordpress.type==='pages'?result?.wordpress?.publishPages:result?.wordpress?.publishPosts):git;
  return <div className="wx wx-stack">
    <div className="wx-line"><div><h2>Releases</h2><p>Compare the build and confirm the exact change before it goes live.</p></div>
      <button className="wx-btn" disabled={busy} onClick={()=>{setError('');void reload().catch(e=>setError(errorMessage(e)));}}>Reload</button></div>
    <div role="status" className={'wx-feedback '+(error?'error':'')}>{busy?'Checking the release…':error||message}</div>
    <fieldset className="wx-stack" disabled={busy}>
      <div className="wx-card wx-stack">
        <div className="wx-line"><h3>{site.domain}</h3><span className={'wx-tag '+(result?.targetVerified?'good':'warn')}>
          {result?.targetVerified?'Target verified':'Setup required'}</span></div>
        {site.platform==='wordpress'?<p>WordPress REST · {directory.adapter?'Connected':'Setup required'}</p>:
          <p>{site.repository||'No verified repository'} · {site.branch} · {site.deployment||'No verified deployment'}</p>}
        {adapter&&!result?.app&&<p>Install the GitHub App for this environment to recheck builds and prepare pull requests.</p>}
        {result?.adapter==='static'&&<p>Public HTML layout verified for editing and preview. An owner can open an accepted revision and download its change request from Review. Live publication requires a reviewed build adapter for this repository.</p>}
        {!result?.adapter&&<p>To release a site, connect WordPress or have its repository adapter verified.</p>}
        {owner&&<div className="wx-actions">
          <button className="wx-btn" onClick={()=>go('connections')}>Connections</button>
          {git&&<><button className="wx-btn" onClick={()=>run({action:'verify-target'},'The deployment matches the repository branch.')}>Check live target</button>
            {!result.entries.some(x=>x.kind==='adapter'&&!['invalidated','abandoned','failed'].includes(x.state))&&
              <button className="wx-btn" onClick={()=>run({action:'adapter'},'Adapter review opened. Check its build below.')}>Check pilot adapter PR</button>}</>}
        </div>}
        {result?.wordpress&&<small>WordPress · {result.wordpress.publishPages?'Page publishing':'Pages cannot be published'} · {result.wordpress.publishPosts?'Post publishing':'Posts cannot be published'} · {result.wordpress.upload?'Media uploads':'No media uploads'}</small>}
        {result?.environment==='preview'&&<p className="wx-note">Preview can review builds. Live publishing is disabled here.</p>}
        {!owner&&<small>Only an owner can authorize publication.</small>}
      </div>
      {!!queue.length&&<section className="wx-card wx-stack"><h3>Accepted revisions</h3>
        {queue.map(x=><div className="wx-row" key={x.id}><div className="wx-grow"><strong>{x.title}</strong><small>{x.path} · {time(x.updated)}</small></div>
          <button className={'wx-btn '+(selected===x.id?'primary':'')} onClick={()=>view(x.id)}>View revision</button>
          {enabled&&<button className="wx-btn primary" onClick={()=>stage(x)}>{wp?'Prepare WordPress draft':'Prepare pull request'}</button>}</div>)}
      </section>}
      {result?.entries.map(r=><article className="wx-card wx-stack" key={r.id}>
        <div className="wx-line"><h3>{r.kind==='adapter'?'Website adapter':r.wordpress?.path||r.path}</h3><span className={chip(r)}>{labels[r.state]}</span></div>
        <RecordLinks r={r}/>
        <small>{time(r.created)} · {r.author}</small>
        {!!r.checks.length&&<div className="wx-stack">{r.checks.map((x,i)=><div className="wx-line" key={i}>
          <div className="wx-grow"><strong>{x.name}</strong><small>{x.source}</small></div>
          <span className={'wx-tag '+(x.status==='success'?'good':'warn')}>{x.status}</span></div>)}</div>}
        {r.wordpress?.reason&&<p className="wx-note">{r.wordpress.reason}</p>}
        {r.error&&<p className="wx-error">{r.error}</p>}
        <div className="wx-actions">
          {r.canPreview&&<button className="wx-btn primary" onClick={()=>preview(r)}>{r.wordpress?'View draft snapshot':'View compiled preview'}</button>}
          {r.doc&&<button className="wx-btn" onClick={()=>view(r.doc!,r.revision||undefined)}>Review version</button>}
          {enabled&&['opened','ready','approved'].includes(r.state)&&<button className="wx-btn"
            onClick={()=>run({action:'refresh',release:r.id},r.wordpress?'WordPress source and draft verified.':'Build and checks verified.')}>{r.wordpress?'Recheck draft':'Check build'}</button>}
          {publishable(r)&&result?.canPublish&&r.state==='approved'&&<button className="wx-btn primary" onClick={()=>setStaged({type:'publish',record:r})}>Publish…</button>}
          {enabled&&['merging','deploying'].includes(r.state)&&<button className="wx-btn primary"
            onClick={()=>run({action:'verify',release:r.id},'Verified the public page. Impact tracking has started.')}>Verify deployment</button>}
          {owner&&['preparing','opened','ready','approved'].includes(r.state)&&<button className="wx-btn danger" onClick={()=>setStaged({type:'withdraw',record:r})}>Withdraw…</button>}
        </div>
        <details className="wx-inset wx-expand"><summary>Release record</summary>
          <div className="wx-stack">
            {Object.entries({Base:r.base,Branch:r.branch,[r.wordpress?'Draft SHA-256':'Reviewed commit']:r.head,'Artifact SHA-256':r.digest,'HTML SHA-256':r.htmlHash,
              'Approved by':r.approvedBy,'Requested by':r.submittedBy,[r.wordpress?'Live SHA-256':'Deployment commit']:r.merge,'Verified live':r.publishedAt&&time(r.publishedAt)})
              .filter(x=>x[1]).map(([k,v])=><div key={k}><small>{k}</small><code className="wx-code">{v}</code></div>)}
            {r.previous&&r.doc&&<button className="wx-btn" onClick={()=>view(r.doc!,r.previous!)}>Review previous live version</button>}
          </div>
        </details>
      </article>)}
      {result&&!result.entries.length&&!queue.length&&<div className="wx-empty"><strong>No releases yet</strong><p>Accept a revision in the page editor to start a release.</p></div>}
    </fieldset>
    {build&&<div role="dialog" aria-label="Release preview" aria-modal="true" className="wx-editor">
      <header className="wx-edit-top">
        <button className="wx-btn" aria-label="Close release preview" onClick={()=>setBuild(undefined)}><CloseIcon/></button>
        <div className="wx-grow"><strong>{site.domain}{build.row.wordpress?.path||build.row.path}</strong><small>{build.data.head}</small></div>
        {build.row.wordpress&&<RecordLinks r={build.row}/>}
        {publishable(build.row)&&build.data.proof&&<button className="wx-btn primary" onClick={()=>setStaged({type:'approve',proof:build.data.proof,record:build.row})}>{build.row.wordpress?'Approve draft…':'Approve build…'}</button>}
      </header>
      <section className="wx-stage" style={{flex:1}}>
        <div className="wx-preview-bar"><div className="wx-switch">
          <button aria-pressed={!mobile} onClick={()=>setMobile(false)}>Desktop</button><button aria-pressed={mobile} onClick={()=>setMobile(true)}>Mobile</button>
        </div><small>{build.row.wordpress?'WordPress content · open the native draft to check the theme':'Compiled build · scripts and submissions disabled'}</small></div>
        <Preview html={build.data.html} mobile={mobile} title="Compiled site"/>
      </section>
    </div>}
    {staged&&<Confirmation item={staged} site={site} close={()=>{setStaged(undefined);setError('');}} busy={busy} error={error}
      send={op=>run(op,{wordpress:'A separate WordPress draft is ready for review.',prepare:'Pull request created. Check the build when GitHub completes validation.',approve:'Approval recorded for the reviewed SHA.',
        publish:'Publication requested. Verify the deployment after the build completes.',withdraw:'Review withdrawn in Studio.'}[staged.type])}/>}
  </div>;
}
