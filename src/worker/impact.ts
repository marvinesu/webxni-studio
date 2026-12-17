import {publicPath} from '../shared/astro';
import type {ImpactData,Period,SnapshotChannel} from '../shared/impact';
import type {SiteAudit} from '../shared/audits';
import type {Env} from './router';
import {bearer,connection,providerMessage} from './providers';
import {audit,fail,rate} from './policy';
import {findSite,network,type Site,type SiteContext} from './sites';
import {checkStreams,googleToken} from './google';
import {searchConsole,analytics} from './google-reports';
import type {ChannelConfig} from './measurements';

const day=86_400_000;
const stamp=(d:number)=>new Date(d).toISOString().slice(0,10);
export function impactDates(anchor:string,days:number){
  if(![7,28,90].includes(days))fail(400,'Choose a 7, 28 or 90 day comparison');
  const start=Date.parse(anchor.slice(0,10)+'T00:00:00Z');
  // Exclude the day on which the change was made from both samples. Google
  // interprets the same date labels in Search Console and property time zones.
  const offset=(n:number)=>stamp(start+n*day);
  return {before:{starts:offset(-days),ends:offset(-1)},after:{starts:offset(1),ends:offset(days)},due:offset(days+4)};
}
async function localSample(db:D1Database,id:string,period:Period,path?:string,atStart=false){
  const {starts,ends}=period;
  const counts=await db.prepare(`SELECT count(*) total,coalesce(sum(l.status='won'),0) won,
    coalesce(sum(r.kind='call'),0) calls,coalesce(sum(r.kind='form'),0) forms
    FROM leads l LEFT JOIN lead_receipts r ON r.lead_id=l.id AND r.website_id=l.website_id
    WHERE l.website_id=? AND l.status!='spam' AND date(l.created_at) BETWEEN ? AND ?
      AND (? IS NULL OR r.path=?)`).bind(id,starts,ends,path??null,path??null).first<Record<string,number>>();
  const snapshot=await db.prepare(`SELECT summary_json FROM seo_audits WHERE website_id=? AND status='completed'
    AND date(checked_at) BETWEEN ? AND date(?,?) AND json_type(summary_json,'$.findings')='array'
    AND json_extract(summary_json,'$.page.url') IN
      (SELECT 'https://'||canonical_domain||? FROM websites WHERE id=? UNION ALL
       SELECT 'https://www.'||canonical_domain||? FROM websites WHERE id=?)
    ORDER BY checked_at DESC,rowid DESC LIMIT 1`)
    .bind(id,starts,ends,atStart?'+1 day':'+0 days',path||'/',id,path||'/',id).first<string>('summary_json');
  const sample=snapshot?JSON.parse(snapshot) as SiteAudit:null;
  const p=sample?.page;
  const audit=sample&&p?{id:sample.id,checkedAt:p.checkedAt,totals:{
    internalLinks:p.internalLinks,missingAlt:p.missingAlt,unlabeledControls:p.unlabeledControls,
    invalidStructured:p.invalidStructured,redirects:p.redirects,highPriorityFindings:sample.findings.filter(f=>f.priority==='high').length,
    noindex:Number(p.noindex),...(p.sitemap&&p.sitemap.status===200?{sitemapEntries:p.sitemap.locations}:{})
  }}:undefined;
  return {leads:counts??{total:0,won:0,calls:0,forms:0},audit};
}
export async function baselineStatement(db:D1Database,site:Site,id:string,title:string,days:number,revision?:string|null,path?:string){
  const now=await db.prepare("SELECT datetime('now') created").first<string>('created');
  if(!now)fail(503,'Could not determine the measurement date');
  const {before,after,due}=impactDates(now,days);
  if(path)publicPath.parse(path);
  const source=await db.prepare(`SELECT provider,json_extract(public_config,'$.property') property FROM site_connections
    WHERE website_id=? AND state!='disconnected' AND provider IN ('gsc','ga4') AND json_extract(public_config,'$.property') IS NOT NULL`)
    .bind(site.id).all<{provider:string;property:string}>();
  const channels=source.results.map(row=>({...row,...before,days,syncTime:null,totals:{},segments:[]}));
  const data:ImpactData={days,domain:site.canonical_domain,path,window:before,planned:after,channels,...await localSample(db,site.id,before,path,true)};
  return db.prepare(`INSERT OR IGNORE INTO measurement_baselines
    (id,website_id,title,revision_id,period_days,before_json,created_at,due_on) VALUES(?,?,?,?,?,?,?,?)`)
    .bind(id,site.id,title,revision??null,days,JSON.stringify(data),now,due);
}
export async function startBaseline(db:D1Database,site:Site,title:string,days:number,revision?:string,path?:string){
  const id=crypto.randomUUID();
  await (await baselineStatement(db,site,id,title,days,revision,path)).run();
  return id;
}
type Row={id:string;website_id:string;period_days:number;created_at:string;before_json:string;attempts:number};
async function readPair(env:Env,site:Site,original:SnapshotChannel,before:Period,after:Period,path?:string){
  const db=env.WEBXNI_DB!,provider=original.provider;
  if(provider!=='gsc'&&provider!=='ga4')fail(409,'This source has no historical reporting API');
  const current=await connection<ChannelConfig>(db,site.id,provider);
  if(!current||current.config.property!==original.property||!current.config.accountId)fail(409,'Reconnect the original property to measure this change.');
  network(site);
  const token=await googleToken(env,current.config.accountId,site);
  if(provider==='ga4')await checkStreams(env,bearer(token),original.property,site,current.config.streamHash);
  const query=provider==='gsc'?searchConsole:analytics;
  const results:SnapshotChannel[]=[];
  for(const period of [before,after]){
    const metrics=await query(env,site.canonical_domain,original.property,token,period,{totalsOnly:true,path});
    results.push({...original,...period,...metrics,syncTime:new Date().toISOString(),notice:Object.keys(metrics.totals).length?undefined:'No provider rows in this period'});
  }
  const check=await connection<ChannelConfig>(db,site.id,provider);
  if(check?.public_config!==current.public_config)fail(409,'The selected property changed. Check the connection.');
  return results;
}
// One comparison per tick. Two report reads, a token refresh and, for
// Analytics, one web stream verification per Google property. No automatic paid model calls or tag changes.
export async function closeBaselines(env:Env){
  const db=env.WEBXNI_DB!;
  const lease=crypto.randomUUID();
  const row=await db.prepare(`UPDATE measurement_baselines SET lease=?,attempts=attempts+1,retry_at=unixepoch()+900 WHERE id=(
    SELECT id FROM measurement_baselines WHERE due_on<=date('now') AND measured_at IS NULL AND stopped_at IS NULL
      AND retry_at<=unixepoch() AND attempts<3 AND website_id IN (SELECT id FROM operational_sites)
      ORDER BY retry_at,due_on,rowid LIMIT 1)
    RETURNING id,website_id,period_days,created_at,before_json,attempts`).bind(lease).first<Row>();
  if(!row)return;
  try{
    const site=await findSite(db,row.website_id);
    const original=JSON.parse(row.before_json) as ImpactData;
    if(!site?.enabled||site.canonical_domain!==original.domain||!original.window)
      fail(409,'This baseline has no current domain and date binding. Start a new comparison.');
    const days=row.period_days;
    const {before,after}=impactDates(row.created_at,days);
    if(original.window.starts!==before.starts||original.window.ends!==before.ends)fail(409,'Baseline dates changed. Start a new comparison.');
    const path=original.path;
    const prior:ImpactData={...original,channels:[]};
    const result:ImpactData={days,domain:original.domain,path,channels:[],window:after,...await localSample(db,site.id,after,path)};
    let incomplete=false;
    for(const channel of original.channels){
      try{
        const [a,b]=await readPair(env,site,channel,before,after,path);
        prior.channels.push(a);result.channels.push(b);
      }catch(e){
        incomplete=true;
        const notice=providerMessage(e);
        prior.channels.push({...channel,notice});
        result.channels.push({...channel,...after,notice,totals:{},segments:[],syncTime:null});
      }
    }
    const message=incomplete?row.attempts<3?'Some provider data is unavailable. Studio will retry in six hours.':'Some provider data is unavailable. Review the connection and retry.':null;
    const updated=await db.prepare(`UPDATE measurement_baselines SET before_json=?,after_json=?,lease=NULL,message=?,
      measured_at=CASE WHEN ?=1 THEN NULL ELSE CURRENT_TIMESTAMP END,retry_at=CASE WHEN ?=1 THEN unixepoch()+21600 ELSE 0 END
      WHERE id=? AND lease=? AND stopped_at IS NULL AND website_id IN (SELECT id FROM operational_sites) RETURNING id`)
      .bind(JSON.stringify(prior),JSON.stringify(result),message,+incomplete,+incomplete,row.id,lease).first();
    if(updated)await audit(db,site.business_id,'scheduler',incomplete?'metrics.partial':'metrics.measured','website',site.id,
      {comparison:row.id,before,after,attempt:row.attempts},'system').run();
  }catch(e){
    await db.prepare('UPDATE measurement_baselines SET lease=NULL,retry_at=unixepoch()+21600,message=? WHERE id=? AND lease=?')
      .bind(providerMessage(e),row.id,lease).run();
  }
}
export async function changeComparison(c:SiteContext,action:'retry'|'stop',id:string){
  await rate(c.db,'change-comparison:'+c.id,10,3600);
  const stop=action==='stop';
  const updated=await c.db.prepare(`UPDATE measurement_baselines SET stopped_at=CASE WHEN ?=1 THEN CURRENT_TIMESTAMP ELSE NULL END,
    message=NULL,retry_at=0,attempts=CASE WHEN ?=1 THEN attempts ELSE 0 END,lease=NULL
    WHERE website_id=? AND id=? AND measured_at IS NULL AND stopped_at IS NULL
    AND (?=1 OR (due_on<=date('now') AND message IS NOT NULL AND lease IS NULL)) RETURNING id`)
    .bind(+stop,+stop,c.id,id,+stop).first();
  if(!updated)fail(409,'Comparison unavailable or already processed');
  await audit(c.db,c.b,c.user,'metrics.'+action,'website',c.id,{comparison:id}).run();
}
