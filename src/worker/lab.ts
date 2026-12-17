import {labSchema,type BrowserCheck} from '../shared/lab';
import type {Finding,Snapshot} from '../shared/audits';
import {publicPath} from '../shared/astro';
import {network,type SiteContext} from './sites';
import {audit,digest,fail,rate,readBody,requireAccess,respond} from './policy';
import {inScope} from './public-site';

export const publicTaskPath=(path:string)=>publicPath.safeParse(path).success&&
  !/^\/(?:wp-|account|logout|login|checkout|unsubscribe|cart|private|auth)/i.test(path);
export const allowedAuditPath=(path:string)=>{
  if(!publicTaskPath(path))fail(400,'Use an approved public page path');
  return path;
};
export async function knownPage(db:D1Database,id:string,path:string){
  if(path==='/')return;
  const known=await db.prepare(`SELECT id FROM site_documents WHERE website_id=? AND path=?
      UNION ALL SELECT id FROM discovery_reports r WHERE r.website_id=? AND EXISTS (
        SELECT 1 FROM json_each(r.report,'$.pages') x WHERE json_extract(x.value,'$.path')=?)
      UNION ALL SELECT r.website_id FROM wordpress_public_reports r
        JOIN operational_sites w ON w.id=r.website_id AND w.canonical_domain=r.domain
        JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=r.domain
        JOIN site_inventory i ON i.website_id=w.id AND i.platform='wordpress'
        WHERE r.website_id=? AND EXISTS(SELECT 1 FROM json_each(r.report,'$.rows') j
          WHERE json_extract(j.value,'$.path')=?) LIMIT 1`)
      .bind(id,path,id,path,id,path).first();
  if(!known)fail(403,'Discover or import this page before requesting a task');
}
export async function recentChecks(db:D1Database,id:string,path:string,limit=12):Promise<BrowserCheck[]>{
  const {results}=await db.prepare(`SELECT id,body,created_at created,CASE WHEN agent_id IS NULL THEN 'import' ELSE 'agent' END source
    FROM browser_reports WHERE website_id=? AND path=? ORDER BY captured_at DESC,rowid DESC LIMIT ?`)
    .bind(id,allowedAuditPath(path),limit).all<{id:string;body:string;created:string;source:'import'|'agent'}>();
  return results.map(({body,...item})=>({...item,report:JSON.parse(body)}));
}
export async function lab(c:SiteContext,agent?:string){
  if(c.request.method==='GET')return respond({checks:await recentChecks(c.db,c.id,c.url.searchParams.get('path')??'/')});
  requireAccess(c.owner||agent&&agent===c.user);
  network(c.site);
  await rate(c.db,'browser:'+c.id,24,3600);
  const report=labSchema.parse(await readBody(c.request,32_000));
  if(!URL.canParse(report.url))fail(400,'Missing browser URL.');
  const url=new URL(report.url);
  if(!inScope(url,c.site.canonical_domain)||url.origin+url.pathname!==report.url)fail(403,'Report must be for this exact website and a public path.');
  const path=allowedAuditPath(url.pathname);
  await knownPage(c.db,c.id,path);
  const stamp=Date.parse(report.capturedAt);
  if(stamp<Date.now()-7*86400000||stamp>Date.now()+300000)fail(400,'Upload a recent browser report from the last seven days.');
  if(report.device==='desktop'?report.width<900:report.width>767)fail(400,'The viewport does not match this device type.');
  const body=JSON.stringify(report),hash=await digest(body);
  const existing=await c.db.prepare('SELECT id FROM browser_reports WHERE website_id=? AND content_sha256=?').bind(c.id,hash).first<string>('id');
  if(existing)return respond({id:existing,duplicate:true});
  const id=crypto.randomUUID();
  await c.db.batch([c.db.prepare(`INSERT INTO browser_reports(id,website_id,path,device,captured_at,agent_id,actor,content_sha256,body)
      VALUES(?,?,?,?,?,?,?,?,?)`).bind(id,c.id,path,report.device,new Date(stamp).toISOString(),agent??null,c.user,hash,body),
    audit(c.db,c.b,c.user,'lab.report','website',c.id,{id,path,device:report.device,hash},agent?'agent':'user')]);
  return respond({id,duplicate:false},201);
}
export async function checksFor(db:D1Database,id:string,path:string){
  const checks=await recentChecks(db,id,path,30);
  return (['mobile','desktop'] as const).flatMap(device=>{
    const found=checks.find(c=>c.report.device===device&&Date.parse(c.report.capturedAt)>=Date.now()-14*86400000);
    return found?[found]:[];
  });
}
export function labFindings(p:Snapshot,checks:BrowserCheck[]){
  const findings:Finding[]=[];
  for(const {report:r} of checks){
    if(r.url!==p.url)continue;
    const prefix=r.device==='mobile'?'Mobile':'Desktop';
    const date=r.capturedAt.slice(0,10);
    const add=(code:string,priority:Finding['priority'],area:Finding['area'],title:string,evidence:string,change:string,metric:string)=>{
      findings.push({code:'lab-'+r.device+'-'+code,priority,area,source:'Chromium lab',url:p.url,title:prefix+' · '+title,
        evidence:evidence+' · '+r.width+'px, '+date+' · controlled first-party load',change,metric});
    };
    if(r.rendering.overflow>2)add('width','high','accessibility','Review horizontal overflow',
      'Page exceeds the viewport by '+r.rendering.overflow+' CSS pixels','Find the element causing overflow, then check content at narrow widths and increased zoom.','Horizontal overflow in CSS pixels');
    if(!r.rendering.h1||r.rendering.h1!==p.headings||!r.rendering.words||p.words>100&&r.rendering.words<p.words/2)
      add('render','medium','discoverability','Compare the rendered page with its source',
        'Rendered words '+r.rendering.words+' vs '+p.words+' in initial HTML. Rendered H1 count '+r.rendering.h1+' vs '+p.headings,
        'Check mobile visibility and JavaScript errors. Ensure primary services, location and contact details remain available.','Visible text, heading count and indexed text');
    if(r.rendering.brokenImages||r.rendering.errors)add('assets','medium','performance','Check failed images and script errors',
      r.rendering.brokenImages+' failed visible images, '+r.rendering.errors+' script errors, '+r.network.blocked+' excluded requests',
      'Inspect missing assets and recheck with the normal network policy. External requests were blocked in this test.','Failed visible images and browser errors');
    const severe=r.accessibility.violations.filter(v=>['critical','serious'].includes(v.impact));
    if(severe.length)add('axe','high','accessibility','Review serious accessibility findings',
      severe.slice(0,5).map(v=>v.id+' ('+v.nodes+')').join(', ')+(severe[0].elements[0]?' · '+severe[0].elements[0]:''),
      'Inspect the flagged elements, correct labels, contrast or semantics and repeat the check with keyboard and screen reader testing.','Serious or critical axe rules');
    if((r.timing.lcp??0)>2500||(r.timing.cls??0)>.1)add('paint','medium','performance','Check loading and layout stability',
      'Lab LCP '+(r.timing.lcp===null?'unavailable':r.timing.lcp+' ms')+' and CLS '+(r.timing.cls??'unavailable'),
      'Trace the largest element and layout shifts, reserve media dimensions and compare under the same conditions. Verify with field data.','Lab LCP, CLS and field percentiles when available');
  }
  return findings;
}
