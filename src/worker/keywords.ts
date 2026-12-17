import {z} from 'zod';
import type {KeywordResult,SearchTarget,TargetList} from '../shared/keywords';
import {connection} from './providers';
import {rangeFor,type ChannelConfig} from './measurements';
import {googleToken} from './google';
import {searchConsole} from './google-reports';
import {inScope} from './public-site';
import {allowedAuditPath} from './lab';
import {audit,digest,fail,rate,readBody,requireAccess,respond} from './policy';
import {network,type SiteContext} from './sites';

const field=(max:number)=>z.string().trim().min(2).max(max).regex(/^[^\u0000-\u001f\u007f]+$/);
const input=z.discriminatedUnion('action',[
  z.object({action:z.literal('add'),keyword:field(120),location:field(100),path:z.string().max(180)}).strict(),
  z.object({action:z.enum(['archive','restore']),id:z.uuid()}).strict(),
  z.object({action:z.literal('sync'),id:z.uuid(),days:z.number().int()}).strict()
]);
type Stored=Omit<SearchTarget,'current'|'previous'>;
type Sample={keyword_id:string;clicks:number|null;impressions:number|null;position:number|null;ctr:number|null;checked_at:string;details_json:string};
const select='SELECT id,keyword,location,target_url target,active FROM seo_keywords WHERE website_id=?';

async function list(c:SiteContext,days:number):Promise<TargetList>{
  rangeFor('gsc',days);
  const {db,id}=c;
  const link=await connection<ChannelConfig>(db,id,'gsc');
  const rows=await db.prepare(select+' ORDER BY active DESC,created_at DESC,rowid DESC LIMIT 300').bind(id).all<Stored>();
  const byKey=new Map<string,KeywordResult[]>();
  if(link?.config.property&&rows.results.length){
    const samples=await db.prepare(`SELECT * FROM (
      SELECT s.*,row_number() OVER(PARTITION BY s.keyword_id ORDER BY json_extract(s.details_json,'$.ends') DESC,s.rowid DESC) seq
      FROM seo_keyword_snapshots s JOIN seo_keywords k ON k.id=s.keyword_id
      WHERE k.website_id=? AND k.active=1 AND s.source='search_console'
        AND json_extract(s.details_json,'$.property')=? AND json_extract(s.details_json,'$.days')=?
        AND json_extract(s.details_json,'$.target')=k.target_url)
      WHERE seq<=2 ORDER BY seq`).bind(id,link.config.property,days).all<Sample>();
    for(const row of samples.results){
      const data=JSON.parse(row.details_json);
      const entries=byKey.get(row.keyword_id)??[];
      entries.push({checked:row.checked_at,clicks:row.clicks,impressions:row.impressions,ctr:row.ctr,position:row.position,
        property:data.property,starts:data.starts,ends:data.ends,segments:data.segments});
      byKey.set(row.keyword_id,entries);
    }
  }
  return {days,connected:!!link?.config.accountId,targets:rows.results.map(row=>{
    const [current=null,previous=null]=byKey.get(row.id)??[];
    return {...row,current,previous};
  })};
}
export async function keywords(c:SiteContext){
  const {db,b,id,user,site}=c;
  if(c.request.method==='GET')return respond(await list(c,Number(c.url.searchParams.get('days')??28)));
  requireAccess(c.edit&&!c.session.service);
  const data=input.parse(await readBody(c.request,3500));
  const log=(action:string,target:string)=>audit(db,b,user,'seo.keyword.'+action,'seo_keyword',target,{websiteId:id});
  if(data.action==='add'){
    const key=crypto.randomUUID(),path=allowedAuditPath(data.path);
    const target='https://'+site.canonical_domain+path;
    if(!inScope(new URL(target),site.canonical_domain))fail(400,'Check the assigned domain.');
    const [saved]=await db.batch([
      db.prepare(`INSERT INTO seo_keywords (id,website_id,keyword,location,target_url,created_by)
        SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM operational_sites WHERE id=? AND business_id=?)
        AND NOT EXISTS(SELECT 1 FROM seo_keywords WHERE website_id=? AND keyword=? COLLATE NOCASE AND location=? COLLATE NOCASE)
        AND (SELECT count(*) FROM seo_keywords WHERE website_id=?)<300 ON CONFLICT DO NOTHING`)
        .bind(key,id,data.keyword,data.location,target,user,id,b,id,data.keyword,data.location,id),
      db.prepare(`INSERT INTO audit_events(id,organization_id,business_id,actor_type,actor_id,action,target_type,target_id,details_json)
        SELECT ?,'webxni',?,'user',?,'seo.keyword.create','seo_keyword',?,? WHERE changes()=1`)
        .bind(crypto.randomUUID(),b,user,key,JSON.stringify({websiteId:id}))
    ]);
    if(!saved.meta.changes)fail(409,'Check active and archived targets for this phrase and location. Each website can keep 300 targets.');
    return respond({id:key},201);
  }
  const row=await db.prepare(select+' AND id=?').bind(id,data.id).first<Stored>();
  if(!row)fail(404,'Search target unavailable');
  if(data.action!=='sync'){
    await db.batch([db.prepare('UPDATE seo_keywords SET active=? WHERE id=? AND website_id=?')
      .bind(+(data.action==='restore'),row.id,id),log(data.action,row.id)]);
    return respond({ok:true});
  }
  requireAccess(c.owner);
  network(site);
  const target=new URL(row.target);
  if(!row.active||!inScope(target,site.canonical_domain)||target.search||target.hash)
    fail(409,'Use an active keyword and an HTTPS page on this website.');
  const path=allowedAuditPath(target.pathname);
  const period=rangeFor('gsc',data.days);
  const link=await connection<ChannelConfig>(db,id,'gsc');
  if(!link?.config.accountId||!link.config.property)fail(409,'Connect a Search Console property first.');
  const {property,accountId}=link.config;
  await rate(db,'keyword:'+id,15,600);
  const token=await googleToken(c.env,accountId,site);
  const result=await searchConsole(c.env,site.canonical_domain,property,token,period,{path,query:row.keyword});
  const stats=result.totals;
  const segments=result.segments.slice(0,8).map(({country,device,clicks,impressions,position})=>({country,device,clicks,impressions,position}));
  const details=JSON.stringify({property,target:row.target,days:data.days,...period,segments});
  // Recheck the property and current site state at the write. Same-day checks
  // update one period and preserve prior daily observations.
  const key=await digest(JSON.stringify([row.id,row.target,property,data.days,period]));
  const [saved]=await db.batch([
    db.prepare(`INSERT INTO seo_keyword_snapshots (id,keyword_id,source,position,impressions,clicks,ctr,details_json)
      SELECT ?,?,'search_console',?,?,?,?,? WHERE EXISTS(SELECT 1 FROM seo_keywords k
        JOIN operational_sites w ON w.id=k.website_id JOIN site_connections c ON c.website_id=w.id
        WHERE k.id=? AND k.active=1 AND k.target_url=? AND w.id=? AND w.canonical_domain=? AND w.business_id=?
          AND c.provider='gsc' AND c.state!='disconnected' AND c.public_config=?)
      ON CONFLICT(id) DO UPDATE SET position=excluded.position,impressions=excluded.impressions,
        clicks=excluded.clicks,ctr=excluded.ctr,details_json=excluded.details_json,checked_at=CURRENT_TIMESTAMP`)
      .bind(key,row.id,stats.impressions>0&&stats.position>0?stats.position:null,stats.impressions??null,stats.clicks??null,
        stats.impressions>0?stats.ctr:null,details,row.id,row.target,id,site.canonical_domain,b,link.public_config),
    db.prepare(`INSERT INTO audit_events(id,organization_id,business_id,actor_type,actor_id,action,target_type,target_id,details_json)
      SELECT ?,'webxni',?,'user',?,'seo.keyword.sync','seo_keyword',?,? WHERE changes()=1`)
      .bind(crypto.randomUUID(),b,user,row.id,JSON.stringify({websiteId:id,days:data.days,...period}))
  ]);
  if(!saved.meta.changes)fail(409,'Website, target or property changed during this request. Check the connection.');
  return respond({ok:true,days:data.days});
}
