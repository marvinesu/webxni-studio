import {useEffect,useRef,useState,type FormEvent} from 'react';
import type {ZoneLinked,ZoneMatches} from '../shared/cloudflare';
import {call,errorMessage,time,type SiteRow} from './live';

const endpoint='/api/portfolio?view=cloudflare';
type Status={saved:boolean;message:string};

export function CloudflareMatcher({sites,reload}:{sites:SiteRow[];reload:()=>void}){
  const [open,show]=useState(false),[busy,work]=useState(''),[error,warn]=useState('');
  const [result,list]=useState<ZoneMatches>(),[selected,select]=useState<string[]>([]);
  const [done,update]=useState<Record<string,Status>>({}),[daily,setDaily]=useState(false);
  const controller=useRef<AbortController|null>(null);
  const halt=useRef(false);
  useEffect(()=>()=>controller.current?.abort(),[]);
  const matches=(result?.matches??[]).filter(m=>sites.some(s=>s.id===m.site&&s.domain===m.hosts[0]&&s.enabled&&s.authorized));
  const available=matches.filter(m=>!done[m.site]?.saved);
  const choices=available.filter(m=>selected.includes(m.site));
  const saved=Object.values(done).filter(x=>x.saved).length;
  function close(){
    if(busy)return;
    show(false);list(undefined);select([]);update({});warn('');setDaily(false);
    if(saved)reload();
  }
  async function check(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy||saved)return;
    const form=e.currentTarget;
    const key=String(new FormData(form).get('token')||'').trim();
    form.reset();
    const c=controller.current=new AbortController();
    work('Checking active zones…');warn('');list(undefined);select([]);update({});setDaily(false);
    try{list(await call<ZoneMatches>(endpoint,{action:'match',key},c.signal));}
    catch(err){if(!c.signal.aborted)warn(errorMessage(err));}
    finally{if(!c.signal.aborted)work('');}
  }
  async function link(){
    if(busy||!choices.length)return;
    const c=controller.current=new AbortController();
    halt.current=false;
    for(const [i,m] of choices.entries()){
      if(halt.current||c.signal.aborted)break;
      work('Connecting '+(i+1)+' of '+choices.length+' · '+m.hosts[0]);
      try{
        const row=await call<ZoneLinked>(endpoint,{action:'link',proof:m.proof,site:m.site,hosts:m.hosts,daily},c.signal);
        const message=['Connected',row.daily?'Daily refresh':'One sync',row.empty?'No edge sample':'28 days',
          row.browser==='reported'?'Browser data available':row.browser==='empty'?'No browser sample':'Browser data unavailable'].join(' · ');
        update(prev=>({...prev,[m.site]:{saved:true,message}}));
        // Drop the temporary encrypted selection as soon as it is consumed.
        list(prev=>prev&&({...prev,matches:prev.matches.map(x=>x.site===m.site?{...x,proof:''}:x)}));
      }catch(err){
        if(!c.signal.aborted)update(prev=>({...prev,[m.site]:{saved:false,message:errorMessage(err)}}));
      }
    }
    if(!c.signal.aborted)work('');
  }
  return <section className="wx-card wx-stack wc-match wc-zones">
    <div className="wx-line">
      <div><strong>Cloudflare Analytics</strong>
        <p>Connect multiple websites with one read-only token. Existing connections stay in place.</p></div>
      <button className="wx-btn" aria-expanded={open} aria-controls="wx-zone-picker" disabled={!!busy}
        onClick={()=>open?close():show(true)}>{open?saved?'Refresh website list':'Close':'Match Cloudflare zones'}</button>
    </div>
    <div id="wx-zone-picker" hidden={!open}>
      {open&&<div className="wx-stack">
        {!result&&!busy&&<form className="wx-stack" onSubmit={check}>
          <p>Create a dedicated <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer">API token</a> with
            Zone Read and Analytics Read only for the intended zones. For browser data, also grant Account Analytics Read on the owning account.</p>
          <p>Checking zones saves no connection. A setup choice expires after 20 minutes. Studio encrypts the token separately for each website you connect.
            Revoking the shared token in Cloudflare affects every site that uses it.</p>
          <div className="wx-actions wc-token">
            <label className="wx-field">Cloudflare portfolio token<input type="password" name="token" required minLength={12} maxLength={1024}
              autoComplete="off" autoCapitalize="none" spellCheck={false}/></label>
            <button className="wx-btn" type="submit">Check zones</button>
          </div>
        </form>}
        {error&&<div role="alert" className="wx-error">{error}</div>}
        {result&&<>
          <p role="status">{matches.length} of {result.eligible} eligible websites matched. Selections expire {time(new Date(result.expires).toISOString())}.
            {matches.length===0?' Check token permissions and domain verification.':''}</p>
          {result.truncated&&<p>Only the first 500 zones were checked. Use the individual website settings for any missing zone.</p>}
          {!saved&&!busy&&<button className="wx-btn" onClick={()=>{list(undefined);select([]);setDaily(false);}}>Use another token</button>}
          {!!matches.length&&<>
            <div className="wx-actions">
              <button className="wx-btn" disabled={!!busy||!available.length} onClick={()=>select(available.map(m=>m.site))}>Select all matched sites</button>
              <button className="wx-btn" disabled={!!busy||!choices.length} onClick={()=>select([])}>Clear site selection</button>
            </div>
            <div className="wc-match-list" role="group" aria-label="Cloudflare website selection">
              {matches.map(m=><label className="wc-match-row" key={m.site}>
                <span className="wx-tick">
                  <input type="checkbox" checked={!!done[m.site]?.saved||selected.includes(m.site)} aria-label={'Include '+m.hosts[0]} disabled={!!busy||done[m.site]?.saved}
                    onChange={()=>select(prev=>prev.includes(m.site)?prev.filter(id=>id!==m.site):[...prev,m.site])}/>
                  <span className="wx-field"><strong>{m.hosts[0]}</strong><small>Zone · {m.zoneName}</small></span>
                </span>
                <span className="wx-field"><small>Reporting only on {m.hosts.join(' and ')}</small>
                  {done[m.site]&&<small className={done[m.site].saved?'':'wx-error'}>{done[m.site].message}</small>}
                </span>
              </label>)}
            </div>
            <label className="wx-tick"><input type="checkbox" checked={daily} disabled={!!busy||!available.length}
              onChange={e=>setDaily(e.target.checked)}/>Refresh the latest 28 days daily. Manage each schedule in Assistant.</label>
            <p>Each connection reads the last 28 complete UTC days. Studio adds no tracking tags. Keep this page open until the imports finish.</p>
            <div className="wx-actions">
              <button className="wx-btn primary" onClick={link} disabled={!!busy||!choices.length}>Connect websites ({choices.length})</button>
              {busy&&<button className="wx-btn" onClick={()=>{halt.current=true;work('Finishing the current website…');}}>Stop after this website</button>}
              {!!saved&&!busy&&<button className="wx-btn" onClick={close}>Show updated connections</button>}
            </div>
          </>}
        </>}
        {busy&&<div role="status" className="wx-note">{busy}</div>}
        {!!saved&&!busy&&<p role="status">{saved} connected. {Object.values(done).filter(x=>!x.saved).length} need attention.</p>}
      </div>}
    </div>
  </section>;
}
