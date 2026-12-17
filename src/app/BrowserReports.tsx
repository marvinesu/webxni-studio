import {useEffect,useState} from 'react';
import type {BrowserCheck,LabReport} from '../shared/lab';
import type {SiteAudit} from '../shared/audits';
import {type SiteRow,within,errorMessage,time} from './live';

const ms=(v:number|null)=>v===null?'Unavailable':v+' ms';
const fmtBytes=(n:number)=>n>=1e6?(n/1e6).toFixed(1)+' MB':Math.round(n/1000)+' kB';

function Report({data,used}:{data:BrowserCheck;used?:boolean}){
  const {report:r}=data;
  const {accessibility:a,rendering:v,network:n,timing:t}=r;
  const severe=a.violations.filter(x=>['serious','critical'].includes(x.impact)).length;
  return <div className="wx-inset wx-stack">
    <div className="wx-line">
      <strong>{r.device==='mobile'?'Mobile':'Desktop'} · {r.width} × {r.height}</strong>
      {used?<span className="wx-tag good">Used in audit</span>:<small>{data.source==='agent'?'Agent report':'Imported report'}</small>}
    </div>
    <small>{time(r.capturedAt)} · Chromium {r.browser.split('.')[0]}</small>
    <div className="wx-lab-values">
      <div><small>Largest paint</small><strong>{ms(t.lcp)}</strong></div>
      <div><small>Layout shift</small><strong>{t.cls??'Unavailable'}</strong></div>
      <div><small>Visible words</small><strong>{v.words.toLocaleString()}</strong></div>
      <div><small>Serious rules</small><strong>{severe}</strong></div>
    </div>
    <details className="wx-expand">
      <summary>Rendering and {a.violations.length} accessibility findings</summary>
      <div className="wx-stack">
        <div className="wx-facts">{Object.entries({
          'First byte':ms(t.ttfb),'First content':ms(t.fcp),'Load event':ms(t.load),'Decoded resources':fmtBytes(n.decodedBytes),
          'Resources loaded':n.loaded,'Excluded requests':n.blocked,'Failed requests':n.failed,
          'Visible H1s':v.h1,'Main landmarks':v.main,'Overflow':v.overflow+' px','Broken visible images':v.brokenImages,
          'Script errors':v.errors
        }).map(([k,value])=><div key={k}><small>{k}</small><strong>{value}</strong></div>)}</div>
        <strong>axe {a.engine}</strong>
        <p>{a.passes} rules passed · {a.incomplete} need manual review. Keyboard and screen reader testing are still needed.</p>
        {a.violations.map((rule,index)=><div key={index}>
          <span className={'wx-tag '+(['serious','critical'].includes(rule.impact)?'warn':'')}>{rule.impact} · {rule.nodes} elements</span>
          <p>{rule.description}</p>
          <small>{rule.id}</small>
          {rule.elements.map((target,i)=><code className="wx-code" key={i}>{target}</code>)}
        </div>)}
        <small>Submitted by {data.source} · HTML SHA-256</small><code className="wx-code">{r.htmlHash}</code>
        <a target="_blank" rel="noreferrer" href={r.url}>{r.url}</a>
      </div>
    </details>
  </div>;
}
export function BrowserReports({site,owner,report}:{site:SiteRow;owner:boolean;report?:SiteAudit|null}){
  const [rows,setRows]=useState<BrowserCheck[]>([]);
  const [error,setError]=useState(''),[message,setMessage]=useState('');
  const [seq,bump]=useState(0),[saving,setSaving]=useState(false);
  const path=report?.page.url?new URL(report.page.url).pathname:'/';
  useEffect(()=>{
    let mounted=true;setError('');setRows([]);
    void within<{checks:BrowserCheck[]}>(site,'lab?path='+encodeURIComponent(path))
      .then(x=>{if(mounted)setRows(x.checks);}).catch(e=>{if(mounted)setError(errorMessage(e));});
    return ()=>{mounted=false;};
  },[site.id,path,seq,report?.id]);
  async function upload(files:File[]){
    if(saving)return;
    setError('');setMessage('');setSaving(true);
    try{
      if(files.length<1||files.length>2)throw Error('Choose one or two Studio browser reports.');
      for(const file of files){
        if(file.size>45000)throw Error('Choose a compact Studio JSON report under 45 KB.');
        const data:LabReport=JSON.parse(await file.text());
        if(data.tool!=='studio-chromium'||new URL(data.url).pathname!==path)throw Error('Choose a report for the displayed path.');
        await within(site,'lab',data);
      }
      setMessage('Reports saved. Run a new page audit to include this evidence in recommendations.');
      bump(n=>n+1);
    }catch(e){setError(errorMessage(e));}finally{setSaving(false);}
  }
  const current=(['mobile','desktop'] as const).flatMap(d=>{
    const row=rows.find(x=>x.report.device===d);
    return row?[row]:[];
  });
  return <section className="wx-card wx-stack wx-lab">
    <div className="wx-line"><h3>Browser checks</h3><span className="wx-tag">Lab data · {path}</span></div>
    <p>Isolated Chromium visits measure first-party rendering and run automated accessibility checks. External requests are blocked. Timing varies with the test host and excludes real visitor interactions.</p>
    {error&&<p className="wx-feedback error" role="alert">{error}</p>}
    {message&&<p role="status">{message}</p>}
    <div className="wx-cols">{current.map(x=><Report key={x.id} data={x} used={report?.browserChecks?.includes(x.id)}/>)}</div>
    {!rows.length&&!error&&<p>No browser report for this page yet.</p>}
    {rows.length>current.length&&<details className="wx-inset wx-expand">
      <summary>Recent runs</summary>
      {rows.map(({id,report:r})=><div className="wx-line" key={id}><span>{time(r.capturedAt)} · {r.device}</span>
        <small>LCP {ms(r.timing.lcp)} · CLS {r.timing.cls??'n/a'} · {r.accessibility.violations.length} rules flagged</small></div>)}
    </details>}
    {owner&&!!site.authorized&&<details className="wx-expand">
      <summary>Add a browser report</summary>
      <div className="wx-stack">
        <p>Run the test from the Studio repository with Chromium installed. Upload the resulting JSON from artifacts/lab. Only use trusted reports for {site.domain} captured within seven days.</p>
        <code className="wx-code">npm run audit:browser -- --domain {site.domain} --path {path}</code>
        <label className="wx-field">Mobile and desktop reports<input type="file" multiple accept=".json,application/json" disabled={saving} onChange={e=>{
          const files=Array.from(e.target.files||[]);e.target.value='';if(files.length)void upload(files);
        }}/></label>
        <small>Agents can submit with the lab:write permission. Each new audit considers the latest report per device from the past 14 days.</small>
      </div>
    </details>}
  </section>;
}
