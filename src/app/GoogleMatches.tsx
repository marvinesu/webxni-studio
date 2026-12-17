import {useEffect,useRef,useState} from 'react';
import type {GoogleMatch,GoogleMatches,GoogleLinked} from '../shared/google-match';
import {call,errorMessage,type SiteRow} from './live';

const url='/api/portfolio?view=google';
const providerName=(provider:string)=>provider==='gsc'?'Search Console':'Google Analytics 4';
type Group={site:SiteRow;options:GoogleMatch[];key:string;label:string};
type Progress={success:boolean;message:string};
function StreamComparison({choice}:{choice?:GoogleMatch}){
  if(!choice)return null;
  const {web,property}=choice;
  return <small>{property}
    {web&&<><br/>Google measurement IDs · {web.ids.join(', ')||'Unavailable'}
      {web.observed&&<><br/>Observed on website · {web.observed}</>}
      {web.check==='matches'&&<><br/>The public tag matches a Google web stream.</>}
      {web.check==='different'&&<span className="wx-error">The IDs differ. Review the stream in Analytics before choosing this property.</span>}
      {web.check==='unknown'&&<><br/>The HTTPS address matches. A direct tag match could not be verified.</>}</>}
  </small>;
}

export function GoogleMatcher({sites,reload}:{sites:SiteRow[];reload:()=>void}){
  const [result,setResult]=useState<GoogleMatches>();
  const [selected,select]=useState<Record<string,string>>({});
  const [status,update]=useState<Record<string,Progress>>({});
  const [daily,setDaily]=useState(false);
  const [busy,setBusy]=useState(''),[error,setError]=useState('');
  const stop=useRef<AbortController|null>(null);
  useEffect(()=>()=>stop.current?.abort(),[]);
  async function scan(){
    if(busy)return;
    const controller=stop.current=new AbortController();
    setBusy('Matching verified domains…');setError('');setResult(undefined);select({});update({});
    try{
      const matches=new Map<string,GoogleMatch>();
      const warnings=new Set<string>();
      let offset=0;
      for(let i=0;i<20;i++){
        const page:GoogleMatches=await call(url,{action:'match',offset},controller.signal);
        for(const row of page.matches)matches.set([row.site,row.provider,row.property].join('|'),row);
        for(const msg of page.warnings)warnings.add(msg);
        if(i===19&&page.next!==null)warnings.add('Checked the first 240 Analytics properties. Use website settings for other properties.');
        setResult({...page,matches:[...matches.values()],warnings:[...warnings]});
        if(page.next===null||page.next<=offset)break;
        setBusy('Checked '+page.examined+' of '+page.total+' Analytics properties…');
        offset=page.next;
      }
    }catch(e){if(!controller.signal.aborted)setError(errorMessage(e));}
    finally{if(!controller.signal.aborted)setBusy('');}
  }
  const groups:Group[]=sites.flatMap(site=>(['gsc','ga4'] as const).flatMap(provider=>{
    const options=(result?.matches??[]).filter(m=>m.site===site.id&&m.provider===provider);
    return options.length?[{site,options,key:site.id+'-'+provider,label:providerName(provider)}]:[];
  }));
  const choices=groups.filter(g=>selected[g.key]&&!status[g.key]?.success);
  const singles=groups.filter(g=>g.options.length===1&&!status[g.key]?.success&&
    (!g.options[0].web||!g.options[0].web.observed||g.options[0].web.check==='matches'));
  const complete=Object.values(status).filter(r=>r.success).length;
  async function link(){
    if(busy||!choices.length)return;
    const controller=stop.current=new AbortController();
    setError('');
    for(const [i,g] of choices.entries()){
      if(controller.signal.aborted)break;
      setBusy('Connecting '+(i+1)+' of '+choices.length+' · '+g.site.domain);
      try{
        const saved=await call<GoogleLinked>(url,{action:'link',proof:selected[g.key],daily},controller.signal);
        update(prev=>({...prev,[g.key]:{success:true,message:(saved.empty?'Connected, no data for this period':'Connected and synchronized')+
          (saved.daily?' · daily refresh':' · one sync')}}));
      }catch(e){
        if(!controller.signal.aborted)update(prev=>({...prev,[g.key]:{success:false,message:errorMessage(e)}}));
      }
    }
    if(!controller.signal.aborted)setBusy('');
  }
  return <section className="wx-card wx-stack wc-match wc-google">
    <div className="wx-line">
      <div><strong>Google property matching</strong>
        <p>Find Search Console properties and Analytics web streams for verified sites. Existing connections stay in place.</p></div>
      <button className="wx-btn" onClick={scan} disabled={!!busy||complete>0}>{result?'Check again':'Review Google matches'}</button>
    </div>
    {busy&&<div role="status" className="wx-note">{busy}</div>}
    {error&&<div role="alert" className="wx-error">{error}</div>}
    {result&&<>
      {result.warnings.map(w=><div role="alert" className="wx-error" key={w}>{w}</div>)}
      {!busy&&<p role="status">{groups.length} possible connections across {result.eligible} eligible sites.
        {' '}{result.examined} Analytics properties checked. {groups.length===0?'Check the Google account and the default HTTPS address of each web stream.':'Choose which properties to import. Matches expire in 20 minutes.'}</p>}
      {groups.length>0&&<>
        <div className="wx-actions">
          <button className="wx-btn" disabled={!!busy||!singles.length} onClick={()=>select(prev=>({...prev,
            ...Object.fromEntries(singles.map(g=>[g.key,g.options[0].proof]))}))}>Select unambiguous matches</button>
          <button className="wx-btn" disabled={!!busy||!choices.length} onClick={()=>select({})}>Clear selections</button>
        </div>
        <div className="wc-match-list">
          {groups.map(g=><div className="wc-match-row" key={g.key}>
            <label className="wx-field" htmlFor={'match-'+g.key}><strong>{g.site.domain}</strong><small>{g.label}</small></label>
            <div className="wx-stack">
              <select id={'match-'+g.key} disabled={!!busy||status[g.key]?.success}
                value={selected[g.key]||''} onChange={e=>select({...selected,[g.key]:e.target.value})}>
                <option value="">Skip this connection</option>
                {g.options.map(o=><option key={o.property} value={o.proof}>{o.label}{o.label===o.property?'':' · '+o.property}</option>)}
              </select>
              <StreamComparison choice={g.options.find(o=>o.proof===selected[g.key])??(g.options.length===1?g.options[0]:undefined)}/>
              {status[g.key]&&<small className={status[g.key].success?'':'wx-error'}>{status[g.key].message}</small>}
            </div>
          </div>)}
        </div>
        <label className="wx-tick"><input type="checkbox" checked={daily} disabled={!!busy} onChange={e=>setDaily(e.target.checked)}/>
          Refresh the selected reports daily. Pause them anytime under Assistant.</label>
        <p>Each import reads the latest 28 days available. No tracking tags are added. Keep this page open until the selected imports finish.</p>
        <div className="wx-actions">
          <button type="button" className="wx-btn primary" disabled={!!busy||!choices.length} onClick={link}>Connect selected ({choices.length})</button>
          {complete>0&&<button className="wx-btn" disabled={!!busy} onClick={reload}>Show {complete} updated {complete===1?'connection':'connections'}</button>}
        </div>
      </>}
    </>}
  </section>;
}
