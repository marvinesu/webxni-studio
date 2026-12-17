import {useEffect,useState} from 'react';
import {call,errorMessage,within,type SiteRef} from './live';
import type {MediaAsset} from '../shared/types';
import {ImageIcon} from './icons';

export const library=(site:SiteRef,archived=false)=>call<{assets:MediaAsset[]}>('/api/businesses/'+site.businessId+'/media?websiteId='+site.id+(archived?'&archived=1':''));
export function FilePreview({file}:{file:MediaAsset}){
  return <div className="wx-photo">{file.mediaType==='image'?<img src={file.contentUrl} loading="lazy" alt={file.altText||''}/>:
    file.mediaType==='video'?<video src={file.contentUrl} controls playsInline preload="metadata" aria-label={file.altText||file.filename}/>:<span>PDF</span>}</div>;
}

function PendingPreview({file}:{file:File}){
  const [src,setSrc]=useState('');
  useEffect(()=>{
    if(!/^(?:image\/(?:png|jpeg|webp|gif|avif)|video\/(?:mp4|webm))$/.test(file.type))return;
    const url=URL.createObjectURL(file);setSrc(url);
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  if(!src)return null;
  return file.type.startsWith('video/')?<video src={src} muted playsInline preload="metadata"/>:<img alt="" src={src} loading="lazy"/>;
}

export function MediaLibrary({site,edit,onUploaded}:{site:SiteRef;edit:boolean;onUploaded?:()=>void}){
  const [assets,setAssets]=useState<MediaAsset[]>([]);
  const [query,setQuery]=useState(''),[project,setProject]=useState(''),[filter,setFilter]=useState('');
  const [archived,setArchived]=useState(false),[show,setShow]=useState(false);
  const [queue,setQueue]=useState<{file:File;alt:string}[]>([]);
  const [group,setGroup]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [details,setDetails]=useState<MediaAsset>();
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    let active=true;
    library(site,archived).then(x=>{if(active)setAssets(x.assets);}).catch(e=>{if(active)setError(errorMessage(e));});
    return ()=>{active=false;};
  },[site.id,archived,refresh]);
  const reload=()=>{setRefresh(n=>n+1);onUploaded?.();};
  const projects=[...new Set(assets.map(f=>f.project||'').filter(Boolean))].sort();
  const shown=assets.filter(f=>(!filter||f.mediaType===filter)&&(!project||f.project===project)&&
    [f.altText,f.filename,f.project].join(' ').toLowerCase().includes(query.toLowerCase()));
  async function saveDetails(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!details||busy)return;
    const data=new FormData(e.currentTarget);
    const description=String(data.get('description')||'').trim(),target=String(data.get('project')||'').trim();
    setError('');setMessage('');setBusy(true);
    try{
      await within(site,'media-details',{id:details.id,description,project:target,
        previous:{project:details.project||'',description:details.altText||''}});
      setDetails(undefined);setMessage('File details updated. Saved page revisions keep their existing text.');
      setProject('');setQuery('');reload();
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  const archive=async(f:MediaAsset)=>{
    setBusy(true);setError('');setMessage('');
    try{
      await call('/api/businesses/'+site.businessId+'/media/'+f.id+'/'+(archived?'restore':'archive')+'?websiteId='+site.id,{});
      reload();setMessage(archived?'File restored':'File archived');
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  };
  async function upload(e:React.FormEvent){
    e.preventDefault();
    setBusy(true);setError('');setMessage('');
    let saved=0,duplicates=0;
    const pending=[];
    for(const [i,item] of queue.entries()){
      setMessage('Uploading '+(i+1)+' of '+queue.length);
      const form=new FormData();
      form.set('websiteId',site.id);form.set('file',item.file);form.set('altText',item.alt);form.set('project',group);
      try{
        if(!item.file.size||item.file.size>20*1024*1024)throw Error('Maximum file size is 20 MB.');
        const result=await call<{duplicate:boolean}>('/api/businesses/'+site.businessId+'/media',form);
        if(result.duplicate)duplicates++;else saved++;
      }catch(err){pending.push(item);setError(item.file.name+' · '+errorMessage(err));}
    }
    setQueue(pending);setMessage(saved+' uploaded · '+duplicates+' already in the library · '+pending.length+' to retry');
    setShow(!!pending.length);setArchived(false);setProject('');setFilter('');setQuery('');setBusy(false);reload();
  }
  return <div className="wx wx-stack">
    <div className="wx-line"><div>{onUploaded?<h2>Project library</h2>:<h1>Project library</h1>}<p>Photos, video and documents for {site.domain}</p></div>
      {edit&&<button className="wx-btn primary" disabled={busy} onClick={()=>setShow(!show)}><ImageIcon/>{show?'Close upload':'Upload files'}</button>}</div>
    {(error||message)&&<div role="status" className={'wx-feedback '+(error?'error':'')}>{error} {message}</div>}
    {show&&<form className="wx-card wx-stack" onSubmit={upload}>
      <h3>Add project files</h3><p>Choose up to 25 files at once. Each file can be up to 20 MB. Use MP4 or WebM for video.</p>
      <div className="wx-cols"><label className="wx-field">Project or collection<input list={'projects-'+site.id} maxLength={100} placeholder="Project name" value={group} onChange={e=>setGroup(e.target.value)}/></label>
      <label className="wx-field">Files<input type="file" multiple disabled={busy} accept="image/png,image/jpeg,image/gif,image/webp,image/avif,video/mp4,video/webm,application/pdf"
        onChange={e=>{const files=[...e.currentTarget.files??[]];setError(files.length>25?'Choose 25 files or fewer':'');
          setQueue(files.length>25?[]:files.map(file=>({file,alt:''})));e.currentTarget.value='';}}/></label></div>
      {queue.map((item,i)=><div className="wx-cols" key={item.file.name+i}><span className="wx-file-pending"><PendingPreview file={item.file}/>{item.file.name} · {(item.file.size/1048576).toFixed(2)} MB</span>
        <label className="wx-field">{item.file.type.startsWith('image/')?'Alt text':'Description (optional)'}
          <input value={item.alt} maxLength={240} required={item.file.type.startsWith('image/')} minLength={item.file.type.startsWith('image/')?3:0}
            onChange={e=>setQueue(queue.map((row,k)=>k===i?{...row,alt:e.target.value}:row))}/></label></div>)}
      {queue.some(item=>item.file.size>14*1048576)&&<div className="wx-note">You can keep files up to 20 MiB in the private library. Publishing a revision with more than 14 MiB in attached files requires a smaller copy or a separate video integration.</div>}
      <button disabled={!queue.length||busy} className="wx-btn primary">Upload {queue.length||''} files</button>
    </form>}
    <datalist id={'projects-'+site.id}>{projects.map(p=><option value={p} key={p}/>)}</datalist>
    <div className="wx-filters">
      <input aria-label="Search media" type="search" placeholder="Search name or description" value={query} onChange={e=>setQuery(e.target.value)}/>
      <select aria-label="Project" value={project} onChange={e=>setProject(e.target.value)}><option value="">All projects</option>{projects.map(p=><option key={p}>{p}</option>)}</select>
      <select aria-label="Media type" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All formats</option>
        <option value="image">Images</option><option value="video">Video</option><option value="document">Documents</option></select>
      <button className="wx-btn" disabled={busy} onClick={()=>{setDetails(undefined);setArchived(!archived);setProject('');setAssets([]);setMessage('');setError('');}}>{archived?'Active files':'Archived files'}</button>
    </div>
    <div className="wx-photos">
      {shown.map(f=><article className="wx-tile" key={f.id}>
        {!archived&&<FilePreview file={f}/>}
        <div className="wx-stack"><strong>{f.altText||f.filename}</strong><p>{f.project&&f.project+' · '}{f.filename} · {(f.bytes/1048576).toFixed(2)} MB</p>
          {typeof f.metadata?.sourceUrl==='string'&&<a href={f.metadata.sourceUrl} target="_blank" rel="noreferrer">Imported source</a>}
          {!archived&&edit&&details?.id===f.id&&<form className="wx-stack wx-file-details" onSubmit={saveDetails}>
            <label className="wx-field">Project name<input name="project" list={'projects-'+site.id} maxLength={100} defaultValue={details.project||''}/></label>
            <label className="wx-field">{f.mediaType==='image'?'Default alt text':'Description'}<textarea name="description" rows={3}
              required={f.mediaType==='image'} minLength={f.mediaType==='image'?3:0} maxLength={240} defaultValue={details.altText||''}/></label>
            <small>These defaults apply the next time you select this file. Saved pages keep their current text.</small>
            <div className="wx-actions"><button className="wx-btn primary" disabled={busy}>Save details</button>
              <button className="wx-btn" type="button" disabled={busy} onClick={()=>setDetails(undefined)}>Cancel</button></div>
          </form>}
          {!archived&&edit&&details?.id!==f.id&&<button type="button" className="wx-btn" disabled={busy} onClick={()=>{setDetails(f);setError('');setMessage('');}}>Edit details</button>}
          <div className="wx-line">{!archived&&<a href={f.contentUrl} target="_blank" rel="noreferrer">Open original</a>}
            {edit&&<button className="wx-btn" disabled={busy||(!archived&&!!f.uses)} onClick={()=>void archive(f)}>{archived?'Restore':f.uses?'Used in '+f.uses+' revisions':'Archive'}</button>}
          </div>
        </div>
      </article>)}
    </div>
    {!shown.length&&<div className="wx-empty"><ImageIcon/><strong>No matching files</strong><p>{assets.length?'Change your filters.':'Files added to this website will appear here.'}</p></div>}
  </div>;
}
