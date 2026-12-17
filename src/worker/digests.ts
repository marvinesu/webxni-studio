import {z} from 'zod';
import {digestSet,periodOf,propertyOf,type DigestRow} from '../shared/digests';
import {network,type SiteContext} from './sites';
import {connection} from './providers';
import {inScope} from './public-site';
import {audit,digest,fail,rate,readBody,requireAccess,respond} from './policy';

const changes=z.discriminatedUnion('action',[
  z.object({action:z.literal('import'),entries:digestSet,confirmDomain:z.string().max(253)}).strict(),
  z.object({action:z.literal('remove'),id:z.uuid(),confirmDomain:z.string().max(253)}).strict()
]);
export async function digests(db:D1Database,id:string):Promise<DigestRow[]>{
  const {results}=await db.prepare(`SELECT id,payload,mapping,imported_at importedAt FROM studio_report_history
    WHERE website_id=? ORDER BY period DESC LIMIT 60`).bind(id).all<Omit<DigestRow,'payload'>&{payload:string}>();
  return results.map(r=>({...r,payload:JSON.parse(r.payload)}));
}
export async function importDigests(c:SiteContext){
  const {id,db,user,b}=c;
  requireAccess(c.owner);
  const input=changes.parse(await readBody(c.request,64_000));
  if(input.confirmDomain!==c.site.canonical_domain)fail(409,'Confirm this domain before changing historical data.');
  await rate(db,'digests:'+id,15,3600);
  if(input.action==='remove'){
    const row=await db.prepare('DELETE FROM provider_digests WHERE id=? AND website_id=? RETURNING digest')
      .bind(input.id,id).first()??await db.prepare('DELETE FROM ga4_digests WHERE id=? AND website_id=? RETURNING digest')
      .bind(input.id,id).first()??await db.prepare('DELETE FROM owner_ga4_history WHERE id=? AND website_id=? AND domain=? RETURNING digest')
      .bind(input.id,id,c.site.canonical_domain).first();
    if(!row)fail(404,'Report not found.');
    await audit(db,b,user,'report.remove','website',id,{id:input.id,digest:row.digest}).run();
    return respond({removed:input.id});
  }
  network(c.site);
  const seen=new Set<string>(),statements=[];
  const existing=(await db.prepare('SELECT kind,property,period,digest FROM studio_report_history WHERE website_id=?')
    .bind(id).all<{kind:string;property:string;period:string;digest:string}>()).results;
  const project=await connection<{property:string}>(db,id,'clarity');
  const stream=input.entries.some(e=>e.kind==='ga4-period')?await connection<{property:string}>(db,id,'ga4'):null;
  const ids=[];
  for(const item of input.entries){
    if(item.received>new Date().toISOString().slice(0,10))fail(400,'Check the report date.');
    const property=propertyOf(item),period=periodOf(item);
    if(item.kind==='search-console-month'){
      if(!URL.canParse(property))fail(403,'Use the exact HTTPS property.');
      const u=new URL(property);
      if(!inScope(u,c.site.canonical_domain)||property!==u.origin+'/')fail(403,'This Search Console report is for another site.');
    }else if(item.kind==='ga4-period'){
      if(stream?.state!=='connected'||stream.config.property!==property)
        fail(409,'Match this GA4 property to the website in Google setup before importing reports.');
    }else if(project?.state!=='connected'||project.config.property!==property)
      fail(409,'Verify this exact Clarity project against the website before importing its reports.');
    const unique=[item.kind,property,period].join('|');
    if(seen.has(unique))fail(409,'Select one report per property and period.');
    seen.add(unique);
    const prior=existing.find(x=>x.kind===item.kind&&x.property===property&&x.period===period);
    const json=JSON.stringify(item),hash=await digest(json);
    if(prior&&prior.digest!==hash)fail(409,'A different report exists for this period. Review it before replacing.');
    if(prior)continue;
    const row=crypto.randomUUID();ids.push(row);
    if(item.kind==='ga4-period')statements.push(db.prepare(`INSERT INTO ga4_digests(id,website_id,kind,property,period,received,payload,digest,imported_by,mapping)
      VALUES(?,?,?,?,?,?,?,?,?,'verified-stream')`).bind(row,id,item.kind,property,period,item.received,json,hash,user));
    else statements.push(db.prepare(`INSERT INTO provider_digests(id,website_id,kind,property,period,received,payload,digest,imported_by)
      VALUES(?,?,?,?,?,?,?,?,?)`).bind(row,id,item.kind,property,period,item.received,json,hash,user));
  }
  if(ids.length)await db.batch([...statements,audit(db,b,user,'report.import','website',id,{ids})]);
  return respond({imported:ids.length,duplicates:input.entries.length-ids.length},ids.length?201:200);
}
