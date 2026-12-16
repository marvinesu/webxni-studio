import type {WorkProps} from './Assistant';
import {time} from './live';

export function Releases({site,directory,owner,view,selected}:Pick<WorkProps,'site'|'directory'|'owner'|'view'>&{selected?:string}){
  const docs=directory.documents.filter(x=>x.state==='accepted'||x.live);
  return <div className="wx wx-stack">
    <div><h2>Releases</h2><p>Review each accepted revision against its target and build before publishing.</p></div>
    <div className="wx-card wx-stack">
      <h3>{site.domain}</h3>
      {site.platform==='wordpress'?<p>WordPress REST · {directory.adapter?'Connected':'Setup required'}</p>:
        <p>{site.repository||'No verified repository'} · {site.branch} · {site.deployment||'No verified deployment'}</p>}
      {!docs.length&&<p>No accepted or published revisions yet.</p>}
      {docs.map(x=><div className="wx-row" key={x.id}><div className="wx-grow"><strong>{x.title}</strong>
        <small>{x.path} · {time(x.updated)}</small></div><span className="wx-tag">{x.state}</span>
        <button className={'wx-btn '+(selected===x.id?'primary':'')} onClick={()=>view(x.id)}>View revision</button></div>)}
      {!owner&&<small>Only an owner can authorize publication.</small>}
    </div>
  </div>;
}
