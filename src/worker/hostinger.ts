import {z} from 'zod';
import {appScope, bearer, remote} from './providers';
import {credential, forget, saveCredential} from './vault';
import {audit,canPublish, fail,rate, requireAccess} from './policy';
import type {SiteContext} from './sites';
import {hostKey, publicDomain} from './public-site';

const api='https://developers.hostinger.com/api/';
const schema=z.object({domain:z.string(),is_enabled:z.boolean().optional(),username:z.string(),website_type:z.string().nullish()});
const application=z.object({id:z.coerce.string().regex(/^\d+$/),username:z.string().regex(/^[a-zA-Z0-9_-]{1,90}$/),domain:z.string(),url:z.string(),is_valid:z.boolean().optional()});
const registrations=z.array(z.object({domain:z.string(),expires_at:z.string().nullish()}));
const wpEndpoint='hosting/v1/wordpress/installations?ownership=all';
const config=async(c:SiteContext)=>{
  requireAccess(c.admin);
  const token=await credential<string>(c.env,appScope,'hostinger');
  if(!token)fail(409,'Connect Hostinger in administrator settings.');
  return bearer(token);
};
async function installations(c:SiteContext,headers:Record<string,string>){
  const data=await remote(c.env,'Hostinger WordPress',api+wpEndpoint,{headers});
  const parsed=z.array(application).safeParse(data);
  if(!parsed.success)fail(502,'Check the available Hostinger WordPress installations.');
  return parsed.data;
}
export async function unplugHostinger(c:SiteContext) {
  requireAccess(c.admin);
  await c.db.batch([forget(c.env,appScope,'hostinger'),c.db.prepare('DELETE FROM hostinger_sites'),
    audit(c.db,c.b,c.user,'hostinger.disconnect','website',c.id)]);
}
export async function hostingerAvailability(c:SiteContext,confirm:string,enabled?:boolean) {
  requireAccess(c.admin);
  const domain=c.site.canonical_domain;
  if(confirm!==domain||c.site.state==='deleted'||!c.site.authorized)fail(403,'Confirm an authorized site by its exact domain');
  if(enabled!==undefined&&!canPublish(c.env))fail(403,'Change live maintenance only from production.');
  await rate(c.db,'maintenance:'+c.id,8,3600);
  const headers=await config(c);
  const matches=(await installations(c,headers)).filter(x=>{
    try {
      const uri=new URL(x.url);
      return x.is_valid!==false&&hostKey(x.domain)===domain&&hostKey(uri.hostname)===domain&&uri.protocol==='https:'&&uri.pathname==='/'&&!uri.port;
    } catch {return false;}
  });
  if(matches.length!==1)fail(409,'A unique, valid root WordPress installation is required');
  const app=matches[0];
  const base=api+'hosting/v1/accounts/'+app.username+'/wordpress/'+app.id+'/maintenance/';
  const status=async()=>z.object({status:z.enum(['enabled','disabled'])}).parse(
    await remote(c.env,'WordPress maintenance',base+'status',{headers})).status;
  const prior=await status();
  if(enabled!==undefined && (prior==='enabled')!==enabled){
    await audit(c.db,c.b,c.user,'hosting.authorize','website',c.id,{domain,prior,maintenance:enabled}).run();
    await remote(c.env,'Hostinger maintenance',base+'toggle',{method:'PATCH',headers,body:JSON.stringify({enabled})});
  }
  const after=enabled===undefined?prior:await status();
  await c.db.batch([c.db.prepare("UPDATE hostinger_sites SET maintenance=?,updated_at=CURRENT_TIMESTAMP WHERE domain=?").bind(after,domain),
    audit(c.db,c.b,c.user,'hosting.verified','website',c.id,{domain,maintenance:after})]);
  if(enabled!==undefined&&(after==='enabled')!==enabled)fail(502,'Hostinger has not confirmed the requested state. Check before retrying.');
  return {maintenance:after};
}

const agencySite=z.object({details:z.object({
  vhost:z.string().nullish(),
  domains:z.array(z.object({fqdn:z.string().optional()}).passthrough()).nullish(),
}).nullish()});
const pageInfo=z.object({last_page:z.number().int().positive().optional()}).optional();
type Host={domain:string;wordpress:number;annualDate:string|null;maintenance:string|null;checkedAt:string};
type Candidate={id:string;domain:string;aliases:string;status:string};

export async function hostList(c:SiteContext){
  requireAccess(c.admin);
  const {results:hosts}=await c.db.prepare(`SELECT domain,wordpress,annual_date annualDate,maintenance,updated_at checkedAt
    FROM hostinger_sites ORDER BY domain`).all<Host>();
  const {results:sites}=await c.db.prepare(`SELECT w.id,w.canonical_domain domain,coalesce(i.aliases,'[]') aliases,w.status
    FROM websites w JOIN businesses b ON b.id=w.business_id AND b.organization_id='webxni'
    LEFT JOIN site_inventory i ON i.website_id=w.id`).all<Candidate>();
  const domains=new Map(sites.map(s=>[hostKey(s.domain),s]));
  const aliases=new Map(sites.flatMap(s=>(JSON.parse(s.aliases) as string[]).map(name=>[hostKey(name),s] as const)));
  return hosts.map(h=>{
    const primary=domains.get(h.domain),match=primary||aliases.get(h.domain);
    return {...h,websiteId:match?.id??null,matchedDomain:match?.domain??null,match:match?.status==='archived'?'trash':primary?'domain':match?'alias':null};
  });
}

async function agencyDomains(c:SiteContext,headers:Record<string,string>){
  const extra:string[]=[];
  for(let page=1;page<=20;page++){
    const list=z.object({data:z.array(agencySite),meta:pageInfo}).parse(
      await remote(c.env,'Hostinger Agency',api+'agency-hosting/v1/websites?per_page=100&page='+page,{headers}));
    for(const {details} of list.data){
      if(details?.vhost)extra.push(details.vhost);
      for(const item of details?.domains??[])if(item.fqdn)extra.push(item.fqdn);
    }
    if(list.meta?.last_page?page>=list.meta.last_page:list.data.length<100)break;
    if(page===20)fail(502,'More than 2,000 agency sites. Filter the account before importing.');
  }
  return extra;
}

export async function syncHostinger(c:SiteContext,newKey?:string,readDomains=false,readAgency=false) {
  requireAccess(c.admin);
  await rate(c.db,'hostinger-sync',6,3600);
  const headers=newKey?bearer(newKey):await config(c);
  const seen=new Set<string>();
  function include(name:string){
    const host=hostKey(name);
    if(publicDomain(host))seen.add(host);
  }
  for(let page=1;page<=20;page++){
    const list=z.object({data:z.array(schema),meta:pageInfo})
      .parse(await remote(c.env,'Hostinger websites',api+'hosting/v1/websites?per_page=100&page='+page,{headers}));
    for(const site of list.data)include(site.domain);
    if(list.meta?.last_page?page>=list.meta.last_page:list.data.length<100)break;
    if(page===20)fail(502,'More than 2,000 hosted sites. Filter the account before importing.');
  }
  if(readAgency)for(const host of await agencyDomains(c,headers))include(host);
  const wpDomains=new Set<string>();
  for(const app of await installations(c,headers)){
    if(app.is_valid===false||!URL.canParse(app.url))continue;
    const root=new URL(app.url),domain=hostKey(app.domain);
    if(hostKey(root.hostname)!==domain||root.protocol!=='https:'||root.port||root.username||root.password||
      root.search||root.hash||root.pathname!=='/')continue;
    // A managed root WordPress installation may be absent from the owned
    // hosting plans. Discover it without treating it as proof of control.
    include(domain);wpDomains.add(domain);
  }
  if(!seen.size)fail(409,'Hostinger returned no sites for this token.');
  if(seen.size>4000)fail(409,'Use a smaller account to import up to 4,000 domains per refresh.');
  const domains=readDomains?registrations.parse(await remote(c.env,'Hostinger domains',api+'domains/v1/portfolio',{headers})):[];
  const dates=new Map(domains.map(d=>[hostKey(d.domain),d.expires_at?.slice(0,10)]));
  const prior=await c.db.prepare('SELECT domain,annual_date,maintenance FROM hostinger_sites')
    .all<{domain:string;annual_date:string|null;maintenance:string|null}>();
  const saved=new Map(prior.results.map(s=>[s.domain,s]));
  const inventory=[...seen].map(domain=>{
    const previous=newKey?undefined:saved.get(domain);
    const date=readDomains?dates.get(domain):previous?.annual_date;
    const wordpress=wpDomains.has(domain);
    return {domain,wordpress:+wordpress,date:date&&z.iso.date().safeParse(date).success?date:null,
      maintenance:wordpress?previous?.maintenance??null:null};
  });
  // All pages, the encrypted credential, and the audit record commit together.
  // A failed read or write never replaces an account with a partial list.
  const writes=[c.db.prepare('DELETE FROM hostinger_sites')];
  for(let offset=0;offset<inventory.length;offset+=100)writes.push(
    c.db.prepare(`INSERT INTO hostinger_sites(domain,wordpress,annual_date,maintenance)
      SELECT json_extract(value,'$.domain'),json_extract(value,'$.wordpress'),json_extract(value,'$.date'),json_extract(value,'$.maintenance')
      FROM json_each(?)`).bind(JSON.stringify(inventory.slice(offset,offset+100))));
  if(newKey)writes.push(await saveCredential(c.env,appScope,'hostinger',c.user,newKey));
  writes.push(audit(c.db,c.b,c.user,'hostinger.sync','website',c.id,{sites:seen.size,readDomains,readAgency}));
  await c.db.batch(writes);
}
