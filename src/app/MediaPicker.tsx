import {useEffect,useRef,useState} from 'react';
import type {MediaAsset} from '../shared/types';
import type {Photo} from '../shared/astro';

export const descriptionFor=(file:MediaAsset)=>file.altText?.slice(0,200)||'';
export const mediaPath=(file:MediaAsset)=>'asset:'+file.id;

export function MediaPicker({assets,kind,limit=1,used=[],choose}:{
  assets:MediaAsset[];kind:'image'|'video';limit?:number;used?:Photo[];choose:(files:MediaAsset[])=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [open,setOpen]=useState(false),[selected,setSelected]=useState<MediaAsset[]>([]);
  const [group,setGroup]=useState(''),[query,setQuery]=useState('');
  const candidates=assets.filter(f=>f.mediaType===kind&&!used.some(p=>p.src===mediaPath(f)));
  const projects=[...new Set(candidates.map(f=>f.project).filter(Boolean))].sort();
  const visible=candidates.filter(f=>(!group||f.project===group)&&
    [f.altText,f.filename,f.project].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const single=limit===1;
  const noun=kind==='image'?'photos':'videos';
  useEffect(()=>{
    if(!open)return;
    const element=dialog.current;
    element?.showModal();
    return ()=>element?.close();
  },[open]);
  if(!candidates.length||limit<1)return null;
  function toggle(file:MediaAsset){
    if(single){choose([file]);setOpen(false);return;}
    setSelected(selected.some(x=>x.id===file.id)?selected.filter(x=>x.id!==file.id):[...selected,file]);
  }
  return <>
    <button type="button" className="wx-btn" onClick={()=>{setSelected([]);setQuery('');setGroup('');setOpen(true);}}>
      {single?'Browse '+noun:'Add project photos'}</button>
    {open&&<dialog className="wx-picker" ref={dialog} aria-label={'Choose '+noun} onCancel={()=>setOpen(false)}>
      <div className="wx-stack">
        <div className="wx-line"><h2>Choose {noun}</h2><button type="button" className="wx-btn" onClick={()=>setOpen(false)}>Close</button></div>
        <div className="wx-cols">
          <label className="wx-field">Search files<input type="search" placeholder="Name or description" value={query} onChange={e=>setQuery(e.target.value)}/></label>
          <label className="wx-field">Project<select value={group} onChange={e=>setGroup(e.target.value)}>
            <option value="">All projects</option>{projects.map(p=><option key={p} value={p}>{p}</option>)}
          </select></label>
        </div>
        <div className="wx-picker-grid">
          {visible.map(f=>{
            const index=selected.findIndex(x=>x.id===f.id);
            return <button type="button" key={f.id} aria-pressed={index>=0} disabled={index===-1&&selected.length>=limit}
              className="wx-picker-tile" onClick={()=>toggle(f)}>
              {kind==='image'?<img src={f.contentUrl} alt="" loading="lazy"/>:<video src={f.contentUrl} muted playsInline preload="metadata"/>}
              <strong>{f.altText||f.filename}</strong><small>{f.project&&f.project+' · '}{f.filename}</small>
              {index>=0&&<span>{index+1}</span>}
            </button>;
          })}
          {!visible.length&&<p>No matching files.</p>}
        </div>
        {!single&&<div className="wx-line"><small role="status">{selected.length} of {limit} selected</small>
          <button type="button" className="wx-btn primary" disabled={!selected.length} onClick={()=>{choose(selected);setOpen(false);}}>
            Add selected ({selected.length})</button></div>}
      </div>
    </dialog>}
  </>;
}
