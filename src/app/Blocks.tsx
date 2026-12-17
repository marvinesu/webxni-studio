import {MediaPicker,mediaPath,descriptionFor} from './MediaPicker';
import type {MediaAsset} from '../shared/types';
import type {LinkData,Photo,SectionData} from '../shared/astro';
import type {Editable} from '../shared/documents';

export const types={text:'Text',image:'Image',video:'Video',gallery:'Project gallery',cta:'Call to action',services:'Services',location:'Location',event:'Event',form:'Contact form link'};
export type Kind=keyof typeof types;
export function newSection(type:Kind,media:MediaAsset[]):SectionData{
  const id=crypto.randomUUID(),base={id,heading:types[type],body:''};
  const link={label:'Learn more',href:'/'};
  const asset=media.find(a=>a.mediaType==='image');
  const image={src:asset?mediaPath(asset):'',alt:asset?descriptionFor(asset):''};
  const video=media.find(a=>a.mediaType==='video');
  switch(type){
    case 'text':case 'form':return {...base,type};
    case 'cta':case 'location':return {...base,type,link};
    case 'image':return {...base,type,image};
    case 'video':return {...base,type,src:video?'asset:'+video.id:''};
    case 'gallery':return {...base,type,images:[{src:'',alt:''}]};
    case 'event':return {...base,type,link,date:new Date().toISOString().slice(0,10)};
    case 'services':return {...base,type,items:[link]};
  }
}
export function Input({value,onChange,label,rows,limit,placeholder}:{value:string;onChange:(v:string)=>void;label:string;rows?:number;limit?:number;placeholder?:string}){
  return <label className="wx-field">{label}{rows?<textarea rows={rows} maxLength={limit} value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder}/>:
    <input type="text" value={value} maxLength={limit} onChange={e=>onChange(e.target.value)} placeholder={placeholder}/>}</label>;
}
export function reorder<T>(items:T[],i:number,to:number){
  const copy=[...items];
  const [item]=copy.splice(i,1);copy.splice(to,0,item);return copy;
}
export function Order({i,total,move,remove}:{i:number;total:number;move:(n:number)=>void;remove:()=>void}){
  return <div className="wx-actions">
    <button type="button" className="wx-btn" aria-label={'Move item '+(i+1)+' up'} onClick={()=>move(i-1)} disabled={!i}>↑</button>
    <button type="button" className="wx-btn" aria-label={'Move item '+(i+1)+' down'} onClick={()=>move(i+1)} disabled={i===total-1}>↓</button>
    <button type="button" className="wx-btn danger" onClick={remove}>Remove</button>
  </div>;
}
function LinkInput({item,update}:{item:LinkData;update:(v:LinkData)=>void}){
  return <div className="wx-stack">
    <Input label="Link label" limit={200} value={item.label} onChange={label=>update({...item,label})}/>
    <Input label="Destination" placeholder="/contact/ or https://…" value={item.href} onChange={href=>update({...item,href})}/>
  </div>;
}
export function Links({items,update,max=14,fixed=false}:{items:LinkData[];update:(v:LinkData[])=>void;max?:number;fixed?:boolean}){
  return <div className="wx-stack">
    {items.map((item,i)=><div key={i} className="wx-inset wx-stack"><LinkInput item={item} update={v=>update(items.map((row,k)=>k===i?v:row))}/>
      {!fixed&&<Order i={i} total={items.length} move={to=>update(reorder(items,i,to))} remove={()=>update(items.filter((_,k)=>k!==i))}/>}</div>)}
    {!fixed&&<button className="wx-btn" type="button" disabled={items.length>=max} onClick={()=>update([...items,{label:'New link',href:'/'}])}>Add link</button>}
  </div>;
}
export function ChooseFile({media,kind,src,select}:{media:MediaAsset[];kind:'image'|'video';src:string;select:(src:string,alt?:string)=>void}){
  const options=media.filter(f=>f.mediaType===kind);
  const chosen=options.find(f=>mediaPath(f)===src);
  return <div className="wx-stack"><label className="wx-field">{kind==='image'?'Image':'Video'} from library
    <select value={src.startsWith('asset:')?src:''} onChange={e=>{const item=options.find(f=>mediaPath(f)===e.target.value);select(e.target.value,item?descriptionFor(item):'');}}>
      <option value="">{options.length?'Use a site file':'Add a file in Media or enter a site path'}</option>
      {options.map(f=><option value={'asset:'+f.id} key={f.id}>{f.project?f.project+' · ':''}{f.filename}</option>)}
    </select></label>
    {chosen&&kind==='image'&&<img className="wx-file-thumb" src={chosen.contentUrl} alt={chosen.altText||''}/>}
    <MediaPicker assets={media} kind={kind} choose={([file])=>select(mediaPath(file),descriptionFor(file))}/>
    {!src.startsWith('asset:')&&<Input value={src} onChange={v=>select(v)} label="Existing file path" placeholder={kind==='image'?'/images/project.webp':'/videos/tour.mp4'}/>}
  </div>;
}
export function Picture({media,item,update}:{media:MediaAsset[];item:Photo;update:(v:Photo)=>void}){
  return <div className="wx-stack">
    <ChooseFile media={media} kind="image" src={item.src} select={(src,alt)=>update({src,alt:alt||item.alt})}/>
    <Input label="Alt text" limit={200} value={item.alt} onChange={alt=>update({...item,alt})}/>
  </div>;
}
export function BlockForm({block,editable,media,update}:{block:SectionData;editable:Editable;media:MediaAsset[];update:(v:SectionData)=>void}){
  const original=block.type==='original',fields=editable.originals[block.id];
  return <div className="wx-stack">
    {original&&!fields?.heading&&!fields?.body&&<p>This section has a custom layout. You can move or remove it on supported sites.</p>}
    {(!original||fields?.heading)&&<Input label="Section heading" limit={200} value={block.heading} onChange={heading=>update({...block,heading})}/>}
    {(!original||fields?.body)&&<Input label="Section text" rows={4} limit={6000} value={block.body} onChange={body=>update({...block,body})}/>}
    {block.type==='form'&&<p>Links to the verified contact form on this site.</p>}
    {block.type==='image'&&<Picture media={media} item={block.image} update={image=>update({...block,image})}/>}
    {block.type==='video'&&<ChooseFile media={media} kind="video" src={block.src} select={src=>update({...block,src})}/>}
    {block.type==='gallery'&&<>
      <MediaPicker assets={media} kind="image" used={block.images} limit={18-block.images.filter(i=>i.src||i.alt).length}
        choose={items=>update({...block,images:[...block.images.filter(i=>i.src||i.alt),
          ...items.map(file=>({src:mediaPath(file),alt:descriptionFor(file)}))]})}/>
      {block.images.map((img,i)=><div key={i} className="wx-inset wx-stack">
        <Picture media={media} item={img} update={newPhoto=>update({...block,images:block.images.map((photo,k)=>k===i?newPhoto:photo)})}/>
        <Order i={i} total={block.images.length} move={to=>update({...block,images:reorder(block.images,i,to)})}
          remove={()=>update({...block,images:block.images.filter((_,k)=>k!==i)})}/>
      </div>)}
      <button className="wx-btn" disabled={block.images.length>=18} onClick={()=>update({...block,images:[...block.images,{src:'',alt:''}]})}>Add image</button>
    </>}
    {block.type==='event'&&<label className="wx-field">Event date<input type="date" value={block.date} onChange={e=>update({...block,date:e.target.value})}/></label>}
    {(block.type==='location'||block.type==='cta'||block.type==='event')&&<LinkInput item={block.link} update={link=>update({...block,link})}/>}
    {block.type==='services'&&<Links items={block.items} max={20} update={items=>update({...block,items})}/>}
  </div>;
}
