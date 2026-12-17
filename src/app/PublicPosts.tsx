import {useEffect,useState} from 'react';
import type {RouteCheck} from '../shared/cloudflare';
import {postCounts,postFlag,type WordPressCheck,type PostSample} from '../shared/public-posts';
import {within,time,errorMessage} from './live';
import type {WorkProps} from './Assistant';

type Props=Pick<WorkProps,'site'|'go'|'edit'>&{
  data?:WordPressCheck|null;checks:RouteCheck[];reload:()=>void;inspect:(path:string)=>void
};
function recommendation(r:PostSample,status:number|undefined){
  if(r.samePath.length)return 'Verify the correct source ID in WordPress before making edits. Two records can point to the same address.';
  if(r.placeholder)return 'Confirm the page has a purpose and check for search traffic or links before replacing any sample content.';
  if(r.sameText.length)return 'Compare the topics and the search intent. Pick a preferred URL for each distinct topic before planning any changes.';
  if(r.sameTitle.length)return 'Make sure the title describes what is unique about each post. Compare page impressions and clicks.';
  if(status&&status>=400)return 'Check the recorded permalink, the sitemap and the intended public status in WordPress.';
  return 'Review the post for accuracy and see whether it answers a current customer question.';
}

const pageSize=6;
export function PublicPosts({site,data,edit,checks,go,reload,inspect}:Props){
  const [filter,choose]=useState('all'),[search,find]=useState(''),[page,show]=useState(0);
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),[note,setNote]=useState('');
  const [result,save]=useState<RouteCheck>();
  useEffect(()=>{
    if(location.hash==='#wordpress-posts')document.getElementById('wordpress-posts')?.focus();
  },[site.id]);
  const counts=data&&postCounts(data);
  const checked=(path:string)=>result?.path===path?result:checks.find(c=>c.path===path);
  const options=[
    ['all','All reviewed'],['flag','Needs review'],['repeat','Matching text'],['title','Matching titles'],
    ['shared','Shared URL'],['placeholder','Sample content'],['error','HTTP errors']
  ];
  const rows=[...data?.rows??[]].sort((a,b)=>Number(postFlag(b))-Number(postFlag(a)));
  const matches=rows.filter(r=>filter==='all'||filter==='flag'&&postFlag(r)||filter==='repeat'&&r.sameText.length||
    filter==='title'&&r.sameTitle.length||filter==='shared'&&r.samePath.length||filter==='placeholder'&&r.placeholder||
    filter==='error'&&(checked(r.path)?.status??0)>=400)
    .filter(r=>[r.path,r.title,r.id].join(' ').toLowerCase().includes(search.toLowerCase().trim()));
  const start=Math.min(page,Math.max(0,Math.ceil(matches.length/pageSize)-1));
  const current=matches.slice(start*pageSize,start*pageSize+pageSize);
  async function run(label:string,fn:()=>Promise<string>){
    if(busy)return;
    setBusy(label);setError('');setNote('');
    try{setNote(await fn());}catch(e){setError(errorMessage(e));}
    finally{setBusy('');}
  }
  function repeat(){
    void run('Reading the public WordPress post list…',async()=>{
      const v=await within<{count:number;flagged:number}>(site,'wordpress-public',{action:'refresh'});
      show(0);reload();return 'Checked '+v.count+' posts. '+v.flagged+' need review.';
    });
  }
  function verify(path:string){
    void run('Checking the recorded address…',async()=>{
      const row=await within<RouteCheck>(site,'measurements',{action:'check-route',path});
      save(row);reload();return path+' · HTTP '+row.status;
    });
  }
  function brief(post:number){
    if(!data)return;
    void run('Preparing private research…',async()=>{
      const draft=await within<{id:string}>(site,'wordpress-public',{action:'brief',post,checksum:data.checksum});
      go('blog',{post:draft.id});return 'Opening Blog…';
    });
  }
  return <section className="wx-card wx-stack wx-public-posts" id="wordpress-posts" tabIndex={-1} aria-label="WordPress post review">
    <div className="wx-line"><div className="wx-grow"><h3>WordPress post review</h3>
      <p>Find repeated articles and sample text in the public post list. This check needs no WordPress login.</p></div>
      {edit&&<button className="wx-btn" disabled={!!busy} onClick={repeat}>{data?'Refresh post list':'Check public posts'}</button>}
    </div>
    {(busy||error||note)&&<div className={'wx-feedback '+(error?'error':'')} role="status">{error||busy||note}</div>}
    {data&&counts?<><small>Public WordPress REST API · {data.source==='operator'?'Imported':'Checked'} {time(data.checkedAt)} ·
      {' '}{counts.checked} reviewed{data.reportedTotal!==null?' of '+data.reportedTotal+' listed':''}
      {data.excluded?' · '+data.excluded+' unavailable or out of scope':''}</small>
      <div className="wx-actions">
        <span className={'wx-tag '+(counts.flagged?'warn':'good')}>{counts.flagged} need review</span>
        <span className="wx-tag">{counts.repeated} matching text</span>
        <span className="wx-tag">{counts.placeholders} sample content</span>
        <span className="wx-tag">{counts.sharedPaths} sharing a URL</span>
      </div>
      {rows.length>0&&<>
        <div className="wx-filters">
          <input type="search" aria-label="Search public posts" placeholder="Find a post ID, title or path" value={search}
            onChange={e=>{find(e.target.value);show(0);}}/>
          <select value={filter} aria-label="Filter public posts" onChange={e=>{choose(e.target.value);show(0);}}>
            {options.map(([key,name])=><option key={key} value={key}>{name}</option>)}
          </select>
        </div>
        <div>{current.map(r=>{
          const check=checked(r.path);
          const url='https://'+site.domain+r.path;
          return <details key={r.id} className="wx-post-row">
            <summary><span><strong>{r.title||r.path}</strong><small>Post #{r.id} · {r.words} words · {r.modified.slice(0,10)} UTC</small></span>
              <span className="wx-actions">{r.placeholder&&<span className="wx-tag warn">Sample</span>}
                {!!r.sameText.length&&<span className="wx-tag warn">Matching text</span>}
                {!!r.samePath.length&&<span className="wx-tag warn">Shared URL</span>}
                {!!r.sameTitle.length&&!r.sameText.length&&<span className="wx-tag warn">Same title</span>}
                {check&&<span className={'wx-tag '+(check.status>=400?'warn':'good')}>HTTP {check.status}</span>}</span>
            </summary>
            <div className="wx-stack">
              <a href={url} target="_blank" rel="noreferrer">{r.path}</a>
              {r.placeholder&&<p>{r.placeholder==='welcome'?'The title and text match the WordPress welcome example.':'Contains the sample phrases “lorem ipsum” and “dolor sit amet”.'}</p>}
              {[['Same address',r.samePath],['Matching body',r.sameText],['Matching title',r.sameTitle]].map(([title,ids])=>
                Array.isArray(ids)&&ids.length>0?<small key={String(title)}>{title} · {ids.map(n=>'#'+n).join(', ')}</small>:null)}
              <p>{recommendation(r,check?.status)}</p>
              <small>{check?'HTTP '+check.status+' · '+time(check.checkedAt):'No separate URL check saved.'} WordPress can list a post even if its public page fails.</small>
              {edit&&<><div className="wx-actions">
                <button className="wx-btn" disabled={!!busy} onClick={()=>verify(r.path)}>Check public URL</button>
                <button className="wx-btn" disabled={!!busy} onClick={()=>inspect(r.path)}>Review in audit</button>
                <button className="wx-btn primary" disabled={!!busy} onClick={()=>brief(r.id)}>Save research brief</button>
              </div><small>Saves or reopens a private Blog record. The original WordPress article stays unchanged.</small></>}
            </div>
          </details>;
        })}</div>
        <div className="wx-line"><small>{matches.length?start*pageSize+1+'–'+(start*pageSize+current.length)+' of '+matches.length:'No posts match this filter'}</small>
          {matches.length>pageSize&&<div className="wx-actions">
            <button className="wx-btn" disabled={!start} onClick={()=>show(start-1)}>Previous posts</button>
            <button className="wx-btn" disabled={(start+1)*pageSize>=matches.length} onClick={()=>show(start+1)}>Next posts</button></div>}
        </div>
      </>}
      {!rows.length&&<p>{data.returned?'No listed posts could be reviewed safely.':'No published posts returned by WordPress.'}</p>}
      <details className="wx-subtle"><summary>How the check works</summary>
        <p>Studio checks up to {data.limit} recently published posts. Counts overlap. It compares plain text after ignoring punctuation, case and formatting. Bodies need at least 20 words for comparison. Repeated content can be intentional.</p>
        <p>Coverage is separate from the analytics date range. WordPress titles and page content are untrusted data. Check the intended article, its traffic and its links before proposing any changes.</p></details>
    </>:<p>No report saved yet.</p>}
  </section>;
}
