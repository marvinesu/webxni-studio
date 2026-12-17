import {useEffect,useRef,useState,type RefObject} from 'react';
import {builderWidget,equivalent,headingTags,validEdit,type BuilderLibrary,type BuilderReview,type BuilderSource,type Widget} from '../shared/elementor';
import {errorMessage,time,within,type SiteRow} from './live';
import './elementor.css';

type Props={site:SiteRow;leaveGuard:RefObject<(()=>boolean)|null>;owner:boolean;edit:boolean;review:boolean;connected:boolean;selected?:{page:number}};
const labels={review:'Ready for review',dismissed:'Dismissed',draft:'WordPress draft',changed:'Needs verification',creating:'Checking WordPress',unconfirmed:'Check for an existing draft'};
// Private review links may identify a page and widget. They cannot supply
// edits, propose text, trigger a WordPress request or authorize a draft.
function reviewTarget(site:SiteRow){
  const q=new URLSearchParams(location.search);
  const page=q.get('wpPage')||'',widget=q.get('widget')||'';
  if(q.get('site')===site.id&&q.get('builder')==='1'&&/^[1-9]\d{0,8}$/.test(page)&&/^[A-Za-z0-9_-]{1,40}$/.test(widget))
    return {page,widget};
}
const widgetName={paragraph:'Paragraph',button:'Button',image:'Image',heading:'Heading'};

type Picker={library:BuilderLibrary;thumbnails:Record<number,string|null>};
function Thumbnail({src,name}:{src:string|null;name:string}){
  const [failed,setFailed]=useState(false);
  if(!src||failed||!/^data:image\/(jpeg|png|webp|gif|avif);base64,[A-Za-z0-9+/]+=*$/.test(src))
    return <small className="eb-photo">Preview unavailable</small>;
  return <img className="eb-photo" src={src} alt={name} onError={()=>setFailed(true)}/>;
}

function Summary({value:w}:{value:Widget}){
  if(w.kind==='image')return <div><b>Image #{w.image.id}</b><p>{w.image.alt||'No alt text'}</p>
    <a href={w.image.url} target="_blank" rel="noopener noreferrer">View original file</a></div>;
  return <div>{w.kind==='heading'&&<span className="wx-tag">{w.tag.toUpperCase()}</span>}
    <p>{w.text}</p>{w.kind==='button'&&<small>{w.href}</small>}</div>;
}

function Diff({before,after}:{before:Widget;after:Widget}){
  return <div className="eb-change">
    <strong>{widgetName[before.kind]} · {before.id}</strong>
    <div className="wx-cols"><div><small>Current</small><Summary value={before}/></div>
      <div><small>Proposed</small><Summary value={after}/></div></div>
  </div>;
}

export function ElementorDrafts({site,leaveGuard,owner,edit,review,connected,selected}:Props){
  const panel=useRef<HTMLDetailsElement>(null);
  const [open,setOpen]=useState(()=>location.hash==='#elementor'||new URLSearchParams(location.search).get('builder')==='1');
  const [source,setSource]=useState<BuilderSource>();
  const [target]=useState(()=>reviewTarget(site));
  const [page,setPage]=useState(target?.page||'');
  const [widgets,setWidgets]=useState<Widget[]>([]);
  const [choice,setChoice]=useState('');
  const [reason,setReason]=useState('');
  const [picker,setLibrary]=useState<Picker>();
  const library=picker?.library;
  const [history,setHistory]=useState<BuilderReview[]>([]);
  const [focused,setFocus]=useState('');
  const [approved,approve]=useState('');
  const [message,say]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState('');
  const [count,refresh]=useState(0);
  const [search,setSearch]=useState('');
  useEffect(()=>{
    if(!open||!connected)return;
    const abort=new AbortController();
    within<{reviews:BuilderReview[]}>(site,'elementor',undefined,abort.signal).then(v=>{
      if(!abort.signal.aborted)setHistory(v.reviews);
    }).catch(e=>{if(!abort.signal.aborted)setError(errorMessage(e));});
    return ()=>abort.abort();
  },[open,connected,site.id,count]);
  const active=widgets.find(w=>w.id===choice);
  const changed=source?.widgets.flatMap((before,i)=>equivalent(before,widgets[i])?[]:[{before,after:widgets[i]}])??[];
  const valid=source&&changed.length>0&&changed.length<=10&&changed.every(({before,after})=>
    builderWidget.safeParse(after).success&&validEdit(before,after,source.origin));
  const matches=widgets.filter((w,i)=>[w,source?.widgets[i]].some(item=>item&&
    [item.id,item.kind,item.kind==='image'?item.image.alt:item.text].join(' ').toLowerCase().includes(search.trim().toLowerCase())));
  const dirty=!!changed.length||!!reason.trim();
  useEffect(()=>{
    if(!dirty)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    const guard=()=>confirm('Discard your unsaved Elementor edits?');
    leaveGuard.current=guard;
    return ()=>{
      window.removeEventListener('beforeunload',warn);
      if(leaveGuard.current===guard)leaveGuard.current=null;
    };
  },[dirty,leaveGuard]);

  async function run(label:string,work:()=>Promise<void>){
    if(busy)return;
    setBusy(label);say('');setError('');
    try{await work();}catch(e){setError(errorMessage(e));}finally{setBusy('');}
  }
  function openPage(id:number,prior?:BuilderReview){
    if(!connected||!edit||!id||busy||dirty&&!confirm('Discard your unsaved Elementor edits?'))return;
    setOpen(true);
    void run('Checking WordPress',async()=>{
      const {source:current}=await within<{source:BuilderSource}>(site,'elementor?page='+id);
      const reuse=prior?.plan.digest===current.digest&&prior?.plan.page===current.page;
      const changes=reuse?prior.plan.changes:[];
      setSource(current);setPage(String(id));setLibrary(undefined);setSearch('');
      setWidgets(current.widgets.map(w=>changes.find(c=>c.before.id===w.id)?.after??w));
      const request=!prior&&target?.page===String(id)?target.widget:undefined;
      const chosen=request?current.widgets.find(w=>w.id===request)?.id:current.widgets[0]?.id;
      setChoice(changes[0]?.before.id??chosen??'');
      if(request&&!chosen)say('This widget was not found among supported fields. Recheck its ID in the native editor.');
      setReason(reuse?prior.plan.reason:'');setFocus('');approve('');
      if(prior&&!reuse)say('The source has changed. Review the fresh fields before making a new proposal.');
      if(!current.widgets.length)say('No supported plain fields were found. Use the native editor for this page.');
      panel.current?.scrollIntoView({block:'start'});
    });
  }
  useEffect(()=>{if(selected)openPage(selected.page);},[selected]);
  function update(next:Widget){
    setWidgets(old=>old.map(w=>w.id===next.id?next:w));
  }
  function load(page:number){
    void run('Reading the WordPress library',async()=>{
      setLibrary(await within<Picker>(site,'elementor?library='+page));
    });
  }
  function store(){
    if(!source||!valid||reason.trim().length<3)return;
    void run('Saving your proposal',async()=>{
      const result=await within<{review:BuilderReview}>(site,'elementor',{action:'propose',page:source.page,
        source:source.digest,edits:changed.map(c=>c.after),reason});
      setHistory(old=>[result.review,...old].slice(0,20));
      refresh(n=>n+1);setFocus(result.review.id);setReason('');setSource(undefined);setLibrary(undefined);setWidgets([]);approve('');
      say('Proposal saved in Studio. WordPress is unchanged.');panel.current?.scrollIntoView({block:'start'});
    });
  }
  function decide(item:BuilderReview,action:'dismiss'|'create'|'verify'){
    if(action==='create'&&approved!==item.digest)return;
    if(action==='dismiss'&&!confirm('Dismiss this proposal?'))return;
    void run(action==='create'?'Preparing a separate copy in WordPress':'Checking this review',async()=>{
      approve('');
      try{
        const {review:saved}=await within<{review:BuilderReview}>(site,'elementor',{action,id:item.id,digest:item.digest,
          ...(action==='create'?{confirm:'separate-unpublished-draft'}:{})});
        setHistory(old=>old.map(r=>r.id===item.id?saved:r));setFocus(item.id);
        say(action==='dismiss'?'Proposal dismissed.':action==='create'?'WordPress created an unpublished copy. Open the native preview.':'Native draft and source verified.');
      }finally{refresh(n=>n+1);}
    });
  }
  return <details id="elementor" className="wx-card wx-expand eb-panel" ref={panel} open={open}
    onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open);}}>
    <summary>Elementor drafts</summary>
    <div className="wx-stack">
      <p>Edit existing heading, paragraph, button and image widgets in a private proposal. An owner can send the reviewed changes to a separate WordPress draft. The original page stays online.</p>
      {owner&&<details className="wx-inset wx-expand" open={!connected}><summary>Connect the draft tools</summary>
        <ol className="eb-steps">
          <li>Use a dedicated Editor account on {site.domain}. Add its application password in <a href={'/?setup=wordpress&site='+encodeURIComponent(site.id)}>WordPress connections</a>.</li>
          <li>In WordPress, upload and activate <a href="/connectors/webxni-elementor-drafts.zip" download>WebXNI Elementor Drafts</a>. Check the <a href="/connectors/webxni-elementor-drafts.zip.sha256" download>SHA-256 file</a> before installing.</li>
          <li>Open WordPress Settings → WebXNI drafts. Save the same editor username. Keep other applications and the account password private.</li>
          <li>Open a published page below. Only supported classic Elementor widgets are editable. Use Elementor for shared templates, rich text, dynamic fields and publication.</li>
        </ol>
        <p>To disconnect, clear the editor in WordPress and revoke its application password. Existing drafts remain in WordPress.</p>
      </details>}
      {target&&!source&&<p className="wx-note">Review link for page {target.page}, widget {target.widget}. Check the source in WordPress before making any changes.</p>}
      {!connected&&<p>Waiting for this website’s editor connection.</p>}
      {(busy||message||error)&&<div role="status" className={'wx-feedback '+(error?'error':'')}>{busy||error||message}</div>}
      {connected&&<fieldset className="wx-stack" disabled={!!busy}>
        {edit&&<><form className="wx-actions" onSubmit={e=>{e.preventDefault();openPage(Number(page));}}>
          <label className="eb-small">Published page ID<input value={page} type="text" inputMode="numeric" pattern="[1-9][0-9]{0,8}" required onChange={e=>setPage(e.target.value)}/></label>
          <button className="wx-btn" disabled={!page}>Read widgets</button></form>
          <small>Find the page ID in WordPress or choose Read WordPress from the content list.</small></>}
        {source&&!!widgets.length&&<div className="wx-stack wx-inset">
          <div className="wx-line"><div><h3>{source.title}</h3>
            <small>Elementor {source.version} · Page {source.page} · {widgets.length} editable widgets · {source.elements} layout elements</small></div>
            <a href={source.link} target="_blank" rel="noreferrer">View original page</a></div>
          <div className="wx-cols">
            <label>Find a widget<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Text, type or widget ID"/></label>
            <label>Widget<select value={matches.some(w=>w.id===choice)?choice:''} onChange={e=>{setChoice(e.target.value);setLibrary(undefined);}}>
              <option value="">Choose a widget</option>
              {matches.map(w=><option key={w.id} value={w.id}>{widgetName[w.kind]} · {w.id} · {(w.kind==='image'?w.image.alt:w.text).slice(0,52)}</option>)}
            </select></label>
          </div>
          {!matches.length&&<p>No widgets match this search.</p>}
          {active&&matches.some(w=>w.id===active.id)&&<div className="wx-stack">
            <strong>{widgetName[active.kind]} · {active.id}</strong>
            {active.kind!=='image'&&<label>Widget text<textarea value={active.text} rows={active.kind==='paragraph'?5:2}
              maxLength={active.kind==='paragraph'?1800:active.kind==='button'?140:250}
              onChange={e=>update({...active,text:e.target.value})}/></label>}
            {active.kind==='heading'&&<label className="eb-small">Heading tag<select value={active.tag}
              onChange={e=>update({...active,tag:e.target.value as typeof active.tag})}>
              {headingTags.map(t=><option key={t} value={t}>{t.toUpperCase()}</option>)}</select></label>}
            {active.kind==='button'&&<label>Button destination<input value={active.href} maxLength={240} onChange={e=>update({...active,href:e.target.value})}/>
              <small>Keep the same link type. Use a path on this site or a confirmed international phone link beginning with tel:+. Check call tracking first.</small></label>}
            {active.kind==='image'&&<><Summary value={active}/>
              <div className="wx-actions"><button className="wx-btn" onClick={()=>load(1)}>Choose an existing image</button>
                <a href={source.origin+'/wp-admin/media-new.php'} target="_blank" rel="noopener noreferrer">Upload in WordPress</a></div>
              <small>Use authorized photos only. WordPress uploads can become public. Opening the picker loads thumbnails from this website.</small>
              {library&&<div className="wx-stack"><div className="eb-library">
                {library.items.map(({image})=><div key={image.id} className="eb-tile">
                  <Thumbnail src={picker?.thumbnails[image.id]??null} name={image.alt||'WordPress image '+image.id}/>
                  {!picker?.thumbnails[image.id]&&<a href={image.url} target="_blank" rel="noopener noreferrer">Open image #{image.id}</a>}
                  <p>{image.alt||'Add alternative text in WordPress first.'}</p>
                  <button className="wx-btn" disabled={!image.alt||image.id===active.image.id}
                    onClick={()=>{update({...active,image});setLibrary(undefined);}}>Choose #{image.id}</button>
                </div>)}
              </div>
              {!library.items.length&&<p>No eligible photos on this library page.</p>}
              <div className="wx-actions"><button className="wx-btn" disabled={library.page<=1} onClick={()=>load(library.page-1)}>Previous photos</button>
                <small>Library page {library.page}</small><button className="wx-btn" disabled={!library.more||library.page===999} onClick={()=>load(library.page+1)}>Next photos</button>
                <button className="wx-btn" onClick={()=>setLibrary(undefined)}>Close picker</button></div>
              </div>}
            </>}
            <div className="wx-actions"><button className="wx-btn" onClick={()=>update(source.widgets.find(w=>w.id===active.id)!)}>Reset this widget</button></div>
          </div>}
          {!!changed.length&&<>
            <h3>Proposed changes · {changed.length} of 10</h3>
            {changed.map(c=><Diff key={c.before.id} {...c}/>)}
            {!valid&&<p className="wx-note">Check link destinations, field lengths, unsupported markup and the ten-widget limit.</p>}
            <label>Reason for the changes<textarea value={reason} maxLength={400} onChange={e=>setReason(e.target.value)} rows={2}/></label>
            <div className="wx-actions"><button className="wx-btn primary" disabled={!valid||reason.trim().length<3} onClick={store}>Save proposal in Studio</button></div>
          </>}
          <small>These fields show a text and media comparison. Check the theme and responsive design in the native draft preview.</small>
        </div>}
        <div className="wx-line"><h3>Recent proposals</h3><button className="wx-btn" onClick={()=>refresh(n=>n+1)}>Refresh proposals</button></div>
        {!history.length&&<p>No saved proposals for this editor.</p>}
        {history.map(item=><details key={item.id} className="wx-inset wx-expand" open={item.id===focused}
            onToggle={e=>{if(e.currentTarget.open){setFocus(item.id);approve('');}else if(item.id===focused)setFocus('');}}>
          <summary>{item.plan.title} · {labels[item.state]} · {time(item.createdAt)}</summary>
          <div className="wx-stack"><p>{item.plan.reason}</p>
            <small>Page {item.plan.page} · Proposal {item.digest.slice(0,12)} · {item.plan.changes.length} changes</small>
            {item.plan.changes.map(c=><Diff key={c.before.id} {...c}/>)}
            {item.state==='review'&&owner&&<>
              <label className="eb-confirm"><input type="checkbox" checked={approved===item.digest}
                onChange={e=>approve(e.target.checked?item.digest:'')}/>
                <span>I reviewed these changes and authorize one separate, unpublished WordPress draft on {site.domain}.</span></label>
              <div><button className="wx-btn primary" disabled={approved!==item.digest} onClick={()=>decide(item,'create')}>Create separate draft</button></div>
            </>}
            {['creating','unconfirmed','changed'].includes(item.state)&&<p className="wx-note">Check Pages in WordPress. A copy may already exist or have changed. Verification only reads the recorded copy.</p>}
            {item.state==='draft'&&item.preview&&<><a href={item.preview} rel="noopener noreferrer" target="_blank">Preview WordPress draft #{item.draftId}</a>
              <p>Sign in to WordPress with permission to see drafts. Check phone destinations, navigation, images and both screen layouts. Publishing a duplicate page can create a new URL. Use the reviewed edits on the original page only after separate approval.</p></>}
            {item.checkedAt&&<small>Last check · {time(item.checkedAt)}</small>}
            <div className="wx-actions">
              {owner&&item.state!=='review'&&item.state!=='dismissed'&&<button className="wx-btn" onClick={()=>decide(item,'verify')}>Verify native draft</button>}
              {review&&item.state==='review'&&<button className="wx-btn" onClick={()=>decide(item,'dismiss')}>Dismiss proposal</button>}
              {edit&&<button className="wx-btn" onClick={()=>openPage(item.plan.page,item)}>Start revised proposal</button>}
            </div>
          </div>
        </details>)}
      </fieldset>}
    </div>
  </details>;
}
