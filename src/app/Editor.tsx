import {useEffect,useRef,useState} from 'react';
import {assetIds,pageSchema,type PageData,type SectionData} from '../shared/astro';
import {changes,type Directory,type EditorState} from '../shared/documents';
import type {MediaAsset} from '../shared/types';
import {endpoint,errorMessage,within,time,type SiteRow} from './live';
import {BlockForm,Input,Links,Order,Picture,newSection,reorder,types,type Kind} from './Blocks';
import {library,MediaLibrary} from './Media';
import {CloseIcon} from './icons';

function validationMessage(page:PageData){
  const parsed=pageSchema.safeParse(page);
  if(parsed.success)return '';
  const path=parsed.error.issues[0].path;
  const section=path[0]==='sections'&&typeof path[1]==='number'?page.sections[path[1]]:undefined;
  const place=section?'Section '+(Number(path[1])+1)+' · ':path[0]==='hero'?'Hero image · ':path[0]==='navigation'?'Navigation · ':'';
  const label=path.at(-1);
  const hints:Record<string,string>={
    src:section?.type==='video'?'Choose a video or enter a video path.':'Choose a photo or enter an image path.',
    alt:'Add a short description for the photo.',images:'Add one to 18 photos.',date:'Choose the event date.',
    href:'Use a page path, secure web address or phone link.',label:'Add a link label.',heading:'Enter a section heading.',
    title:'Enter a page title.',headline:'Enter a main heading.',items:'Add at least one service.'
  };
  if(path[0]==='sources'||(!path.length&&page.kind==='article'))return 'Include one to 15 secure web addresses as sources, one per line.';
  return place+(hints[String(label)]||'Check the required fields and text lengths.');
}

export function Preview({html,mobile,title}:{html:string;mobile:boolean;title:string}){
  const box=useRef<HTMLDivElement>(null);
  const [size,setSize]=useState({w:800,h:800});
  useEffect(()=>{
    const el=box.current;if(!el)return;
    const obs=new ResizeObserver(([e])=>setSize({w:e.contentRect.width,h:e.contentRect.height}));
    obs.observe(el);
    return ()=>obs.disconnect();
  },[]);
  const width=mobile?390:Math.max(1260,Math.floor(size.w));
  const scale=Math.min(1,size.w/width);
  return <div className="wx-canvas" ref={box}>
    <div className={mobile?'wx-screen mobile':'wx-screen'} style={{width:width*scale,height:size.h}}>
      <iframe title={title} sandbox="allow-same-origin" referrerPolicy="no-referrer" srcDoc={html}
        style={{width,height:Math.max(200,Math.floor(size.h/scale)),transform:'scale('+scale+')',transformOrigin:'0 0'}}/>
    </div>
  </div>;
}
export function Diff({rows}:{rows:ReturnType<typeof changes>}){
  return <div className="wx-stack wx-diff">{rows.length?rows.map((row,i)=><div key={i}><strong>{row.field}</strong>
    {row.before&&<del>{row.before}</del>}{row.after&&<ins>{row.after}</ins>}</div>):<p>No changes from the source.</p>}</div>;
}
type Props={site:SiteRow;initial:EditorState;directory:Directory;edit:boolean;review:boolean;owner:boolean;
  onClose:()=>void;onRelease:(d:EditorState)=>void};
export function Editor({site,initial,directory,edit,review,owner,onClose,onRelease}:Props){
  const [data,setData]=useState(initial);
  const [page,setPage]=useState(data.page);
  const [html,setHtml]=useState(data.html);
  const [media,setMedia]=useState<MediaAsset[]>([]);
  const [blocks,setBlocks]=useState(directory.blocks);
  const [panel,setPanel]=useState<'Content'|'Sections'|'Review'>(edit?'Content':'Review');
  const [mobile,setMobile]=useState(()=>window.matchMedia('(max-width: 700px)').matches),[showPreview,setShowPreview]=useState(false);
  const [buildFile,setBuildFile]=useState<File|null>(null);
  const [files,setFiles]=useState(false),[includeFiles,setIncludeFiles]=useState(false);
  const [busy,setBusy]=useState(false),[previewing,setPreviewing]=useState(false);
  const [error,setError]=useState(''),[renderError,setRenderError]=useState('');
  const [message,setMessage]=useState('');
  const [summary,setSummary]=useState(''),[feedback,setFeedback]=useState('');
  const [kind,setKind]=useState<Kind>('text');
  const [active,setActive]=useState('');
  const doc=data.doc,rev=data.revision;
  const current=(rev?.id??null)===doc.head;
  const dirty=JSON.stringify(page)!==JSON.stringify(data.page);
  const wp=doc.adapter==='wordpress',portable=doc.adapter==='static';
  const fixed=wp||portable;
  const historical=!current;
  const fetchMedia=()=>library(site).then(x=>setMedia(x.assets)).catch(e=>setError(errorMessage(e)));
  useEffect(()=>{void fetchMedia();},[site.id]);
  useEffect(()=>{
    const old=document.body.style.overflow;document.body.style.overflow='hidden';
    return ()=>{document.body.style.overflow=old;};
  },[]);
  useEffect(()=>{
    if(!dirty)return;
    const guard=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true;};
    window.addEventListener('beforeunload',guard);return ()=>window.removeEventListener('beforeunload',guard);
  },[dirty]);
  useEffect(()=>{
    setRenderError('');
    if(!dirty){setHtml(data.html);setPreviewing(false);return;}
    const issue=validationMessage(page);
    if(issue){setPreviewing(false);setRenderError(issue);return;}
    setPreviewing(true);
    const abort=new AbortController();
    const timer=window.setTimeout(()=>{
      within<{html:string}>(site,'editor',{action:'preview',doc:doc.id,page},abort.signal)
        .then(r=>{if(!abort.signal.aborted)setHtml(r.html);})
        .catch(e=>{if(!abort.signal.aborted)setRenderError(errorMessage(e));})
        .finally(()=>{if(!abort.signal.aborted)setPreviewing(false);});
    },620);
    return ()=>{window.clearTimeout(timer);abort.abort();};
  },[page,data.html,dirty,site.id]);
  const patch=(fields:Partial<PageData>)=>{setPage({...page,...fields});setMessage('');};
  const reset=(next:EditorState)=>{
    setBuildFile(null);setIncludeFiles(false);setData(next);setPage(next.page);setHtml(next.html);setFeedback('');setSummary('');setRenderError('');setActive('');
  };
  const guard=()=>!dirty||confirm('Discard the changes that have not been saved?');
  async function run(work:()=>Promise<EditorState>,notice=''){
    setBusy(true);setError('');setMessage('');
    try{reset(await work());setMessage(notice);}catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  const send=(body:object,notice:string)=>run(()=>within(site,'editor',{doc:doc.id,...body}),notice);
  const load=(version:string)=>{if(guard())void run(()=>within(site,'editor?doc='+doc.id+'&revision='+version));};
  const decide=(decision:string)=>send({action:'decision',decision,feedback,revision:rev?.id,hash:rev?.hash},'Decision saved. Nothing was published.');
  async function saveBlock(block:SectionData){
    const label=prompt('Save this reusable block as',block.heading)?.trim();if(!label)return;
    if(blocks.some(b=>b.label===label)&&!confirm('Update the reusable block named '+label+'?'))return;
    try{const out=await within<Directory>(site,'editor',{action:'block',label,block});setBlocks(out.blocks);setMessage('Reusable block saved');}
    catch(e){setError(errorMessage(e));}
  }
  async function exportReview(file?:File){
    if(!rev||busy||dirty||!owner||rev.state!=='accepted'||!current)return;
    setBusy(true);setError('');setMessage('');
    try{
      if(file&&(!file.size||file.size>850000))throw Error('Choose a matching HTML file up to 850,000 bytes.');
      const local=file?{code:await import('./build-review'),bytes:await file.arrayBuffer()}:null;
      const buildSource=local?await local.code.checksum(local.bytes):undefined;
      const request={doc:doc.id,revision:rev.id,hash:rev.hash,media:includeFiles,buildSource};
      const response=await fetch(endpoint(site,'review-package'),{method:'POST',redirect:'error',cache:'no-store',
        headers:{'content-type':'application/json'},
        body:JSON.stringify(request)});
      if(!response.ok)throw Error((await response.json().catch(()=>null))?.error||'Could not download this revision.');
      const bytes=await response.arrayBuffer();
      const checksum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      if(response.headers.get('x-content-sha256')!==checksum)throw Error('The archive did not pass verification. Download it again.');
      const output=local?await local.code.stageFiles(local.bytes,bytes,{...request,domain:site.domain,path:doc.path}):bytes;
      const link=document.createElement('a');
      link.download=site.domain+(local?'-build-review-':'-review-')+rev.hash.slice(0,12)+'.zip';
      link.href=URL.createObjectURL(new Blob([output as BlobPart],{type:'application/zip'}));
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      setMessage(local?'Build files verified. Review in an isolated copy. Nothing was published.':'Review ZIP verified. Keep the download private.');
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  function addBlock(block:SectionData){
    patch({sections:[...page.sections,block]});setActive(block.id);
    setTimeout(()=>document.getElementById('block-'+block.id)?.scrollIntoView({block:'nearest'}),10);
  }
  const previewNote=renderError?'Showing the last valid preview':previewing?'Updating…':dirty?'Unsaved preview':rev?'Saved '+rev.hash.slice(0,10):'Imported source';
  const canSave=edit&&dirty&&!busy&&!previewing&&!renderError&&current;
  const differences=dirty?changes(data.page,page):data.changes;
  const nativeCount=page.sections.filter(s=>s.type==='original').length;
  return <div className="wx wx-editor" role="dialog" aria-modal="true" aria-label="Page editor">
    <header className="wx-edit-top">
      <button className="wx-btn" aria-label="Close page editor" disabled={busy} onClick={()=>{if(guard())onClose();}}><CloseIcon/></button>
      <div className="wx-grow"><strong>{page.title||doc.path}</strong><small>{site.domain}{doc.path}</small></div>
      <span className="wx-tag">{dirty?'Unsaved':rev?.state||'Source'}</span>
      <button className="wx-btn wx-phone-only" onClick={()=>setShowPreview(!showPreview)}>{showPreview?'Edit':'Preview'}</button>
      {edit&&<button className="wx-btn primary" disabled={!canSave} title={renderError||undefined} onClick={()=>void send({action:'save',page,parent:doc.head,summary:summary.trim()||'Edit '+doc.path+' in Studio'},'Draft saved. Open Review to compare changes.')}>Save draft</button>}
    </header>
    <div className={'wx-edit-work '+(showPreview?'see-preview':'')}>
      <section className="wx-inspector">
        <div className="wx-switch">{(['Content','Sections','Review'] as const).map(name=><button key={name} aria-pressed={panel===name} onClick={()=>setPanel(name)}>{name}</button>)}</div>
        <div className="wx-inspector-body">
          {(error||renderError||message)&&<div className={'wx-feedback '+(error||renderError?'error':'')} role="status">{error||renderError||message}</div>}
          {historical&&<div className="wx-note">Viewing an earlier revision. <button className="wx-btn" onClick={()=>load(doc.head!)}>Latest</button></div>}
          {panel!=='Review'&&<fieldset className="wx-stack" disabled={!edit||busy||historical}>
            {panel==='Content'&&<>
              <h3>Page content</h3>
              <Input label={wp?'Page title':'Main heading'} rows={2} limit={wp?160:200} value={page.headline} onChange={headline=>patch(wp?{headline,title:headline}:{headline})}/>
              {portable&&data.editable.headingParts&&data.editable.headingParts>1&&<small>The heading uses {data.editable.headingParts} styled parts. Use at least that many words and check the line breaks in both views.</small>}
              {data.editable.intro?<Input label="Introduction" rows={4} limit={1500} value={page.intro} onChange={intro=>patch({intro})}/>:
                page.intro&&<p>Linked introduction is preserved by the site template.</p>}
              {data.editable.hero&&<details className="wx-inset">
                <summary>{portable?'Feature image':'Hero image'}</summary>
                {page.hero?<Picture media={media} item={page.hero} update={hero=>patch({hero})}/>:
                  <button className="wx-btn" onClick={()=>patch({hero:{src:'',alt:''}})}>Add hero image</button>}
                {page.kind!=='existing'&&page.hero&&<button className="wx-btn" onClick={()=>patch({hero:null})}>Remove image</button>}
              </details>}
              <h3>{wp?'Excerpt':'Search appearance'}</h3>
              {!wp&&<Input label="SEO title" rows={2} limit={160} value={page.title} onChange={title=>patch({title})}/>}
              <Input label={wp?'Post excerpt':'Meta description'} rows={4} limit={320} value={page.description} onChange={description=>patch({description})}/>
              {!wp&&<div className="wx-snippet"><small>{site.domain}{doc.path}</small><strong>{page.title}</strong><p>{page.description}</p></div>}
              {!wp&&(!portable||page.navigation.length>0)&&<details className="wx-inset"><summary>Page navigation · {page.navigation.length} links</summary>
                <p>These links appear on this page. Phone links are preserved.</p>
                <Links fixed={portable} items={page.navigation} update={navigation=>patch({navigation})}/></details>}
              {page.kind==='article'&&<Input label="Source URLs, one per line" rows={4} value={page.sources.join('\n')} onChange={v=>patch({sources:v.split('\n')})}/>}
              <Input label="Revision summary" value={summary} onChange={setSummary} limit={300} placeholder="What did you change?"/>
            </>}
            {panel==='Sections'&&<>
              <div className="wx-line"><h3>Sections · {page.sections.length}</h3><button className="wx-btn" onClick={()=>setFiles(true)}>Media</button></div>
              {fixed&&<p>Original {wp?'WordPress':'page'} text keeps its position. New sections are appended below it.</p>}
              {page.sections.map((s,i)=><div className="wx-block" id={'block-'+s.id} key={s.id}>
                <button className="wx-block-name" aria-expanded={active===s.id} onClick={()=>setActive(active===s.id?'':s.id)}>
                  <span>{String(i+1).padStart(2,'0')}</span><strong>{s.heading||s.body.slice(0,60)||'Original section'}</strong>
                  <small>{s.type==='original'?'Original':types[s.type]}</small></button>
                {active===s.id&&<div className="wx-block-content wx-stack">
                  <BlockForm media={media} block={s} editable={data.editable} update={next=>patch({sections:page.sections.map(row=>row.id===s.id?next:row)})}/>
                  {renderError?.startsWith('Section '+(i+1)+' · ')&&<small className="wx-note">{renderError}</small>}
                  {!(fixed&&s.type==='original')&&<Order i={i-(fixed?nativeCount:0)} total={page.sections.length-(fixed?nativeCount:0)}
                    move={to=>patch({sections:reorder(page.sections,i,to+(fixed?nativeCount:0))})}
                    remove={()=>{patch({sections:page.sections.filter(row=>row.id!==s.id)});setActive('');}}/>}
                  {s.type!=='original'&&<button className="wx-btn" onClick={()=>void saveBlock(s)}>Save as reusable block</button>}
                </div>}
              </div>)}
              <div className="wx-inset wx-stack">
                <label className="wx-field">Block type<select value={kind} onChange={e=>setKind(e.target.value as Kind)}>{Object.entries(types).filter(([t])=>!fixed||t!=='form').map(([t,label])=><option value={t} key={t}>{label}</option>)}</select></label>
                <button className="wx-btn primary" disabled={page.sections.length>=42} onClick={()=>addBlock(newSection(kind,media))}>Add section</button>
                {!!blocks.length&&<label className="wx-field">Use saved block<select value="" onChange={e=>{
                  const item=blocks.find(b=>b.id===e.target.value);if(item)addBlock({...item.block,id:crypto.randomUUID()});
                }}><option value="">Select a block</option>{blocks.map(b=><option key={b.id} value={b.id}>{b.label}</option>)}</select></label>}
              </div>
            </>}
          </fieldset>}
          {panel==='Review'&&<div className="wx-stack">
            <h3>{dirty?'Unsaved differences':'Review changes'}</h3>
            {rev&&<><p>{rev.summary}</p><small>{rev.author} · {time(rev.createdAt)}</small><code className="wx-code">{rev.hash}</code></>}
            {data.evidence.length>0&&<div className="wx-inset wx-stack"><strong>Agent evidence</strong>{data.evidence.map((e,i)=><div key={i}>
              <a href={e.url} target="_blank" rel="noreferrer">{e.source}</a><p>{e.observation}</p></div>)}</div>}
            {rev?.feedback.map((note,i)=><p className="wx-note" key={i}>{note.user} · {note.decision} {note.feedback}</p>)}
            {!dirty&&current&&rev&&<fieldset className="wx-stack" disabled={busy}>
              {rev.state==='draft'&&edit&&<button className="wx-btn primary" onClick={()=>void decide('review')}>Request review</button>}
              {rev.state==='review'&&review&&<>
                <Input label="Feedback" value={feedback} limit={1200} rows={3} onChange={setFeedback}/>
                <button className="wx-btn primary" onClick={()=>void decide('accepted')}>Accept this revision</button>
                <div className="wx-actions">
                  <button className="wx-btn" disabled={!feedback.trim()} onClick={()=>void decide('changes')}>Request changes</button>
                  <button className="wx-btn danger" disabled={!feedback.trim()} onClick={()=>void decide('declined')}>Decline</button>
                </div><p>Acceptance allows a release review. Publication requires an owner.</p>
              </>}
              {owner&&rev.state==='accepted'&&<button className="wx-btn primary" onClick={()=>onRelease(data)}>Review release options</button>}
            </fieldset>}
            {owner&&current&&!dirty&&rev?.state==='accepted'&&<details className="wx-inset wx-expand" open={portable}>
              <summary>Private change request</summary>
              <div className="wx-stack">
                <p>Download the exact reviewed text, changes and file checksums for repository work. This leaves the public website unchanged.</p>
                {assetIds(page).size>0&&<label className="wx-tick">
                  <input type="checkbox" disabled={busy} checked={includeFiles} onChange={e=>setIncludeFiles(e.target.checked)}/>
                  Include original media · up to 14 MiB</label>}
                <button className="wx-btn" disabled={busy} onClick={()=>void exportReview()}>Download review ZIP</button>
                {portable&&<details key={rev.id} className="wx-expand">
                  <summary>Prepare files for a test build</summary>
                  <div className="wx-stack">
                    <p>Choose <strong>{page.kind==='existing'?page.path:'/'}index.html</strong> from the original site build. The file stays in this browser. Studio checks its SHA-256 before generating any files.</p>
                    <label className="wx-build-file">Original build HTML
                      <input type="file" accept=".html,text/html" disabled={busy} onChange={e=>{setBuildFile(e.target.files?.[0]??null);setError('');setMessage('');}}/></label>
                    {assetIds(page).size>0&&!includeFiles&&<small>Check “Include original media” above to prepare the files.</small>}
                    <small>Keep the ZIP private. It contains the proposed page and its original scripts. Inspect it in an isolated copy of the build with outbound connections off.</small>
                    <button className="wx-btn" disabled={busy||!buildFile||(assetIds(page).size>0&&!includeFiles)}
                      onClick={()=>{if(buildFile)void exportReview(buildFile);}}>Verify and prepare files</button>
                  </div>
                </details>}
              </div>
            </details>}
            <details className="wx-inset" open><summary>Changes · {differences.length}</summary><Diff rows={differences}/></details>
            <h3>Revision history</h3>
            {edit&&doc.head&&<button disabled={busy||dirty} className="wx-btn" onClick={()=>void send({action:'restore',revision:null,parent:doc.head},'Source restored to a new draft')}>Restore original as draft</button>}
            {data.versions.map(v=><div className="wx-stack wx-inset" key={v.id}><span className="wx-tag">{v.state}</span>
              <strong>{v.summary}</strong>{v.articleVersion&&<small>Prepared from Blog version {v.articleVersion}</small>}<small>{time(v.createdAt)} · {v.author}</small>
              <div className="wx-actions"><button className="wx-btn" disabled={busy||rev?.id===v.id} onClick={()=>load(v.id)}>View</button>
              {edit&&v.id!==doc.head&&<button className="wx-btn" disabled={busy||dirty} onClick={()=>void send({action:'restore',revision:v.id,parent:doc.head},'Restored as a new draft')}>Restore as draft</button>}</div>
            </div>)}
          </div>}
        </div>
      </section>
      <section className="wx-stage">
        <div className="wx-preview-bar">
          <div className="wx-switch">
            <button aria-pressed={!mobile} onClick={()=>setMobile(false)}>Desktop</button>
            <button aria-pressed={mobile} onClick={()=>setMobile(true)}>Mobile</button>
          </div>
          <small>{wp?'WordPress content preview':portable?'Public layout · draft only':'Site layout'} · {previewNote}</small>
        </div>
        <Preview html={html} mobile={mobile} title="Page preview"/>
      </section>
    </div>
    {files&&<div className="wx-shade"><section className="wx-pop">
      <button className="wx-btn" onClick={()=>setFiles(false)}>Back to editor</button>
      <MediaLibrary site={site} edit={edit} onUploaded={()=>void fetchMedia()}/>
    </section></div>}
  </div>;
}
