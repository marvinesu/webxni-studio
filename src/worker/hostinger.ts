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
export async function syncHostinger(c:SiteContext,newKey?:string,readDomains=false) {
  requireAccess(c.admin);
  await rate(c.db,'hostinger-sync',6,3600);
  const headers=newKey?bearer(newKey):await config(c);
  const sites=[] as z.infer<typeof schema>[];
  for(let page=1;page<=20;page++){
    const list=z.object({data:z.array(schema),meta:z.object({last_page:z.number().optional()}).optional()})
      .parse(await remote(c.env,'Hostinger websites',api+'hosting/v1/websites?per_page=100&page='+page,{headers}));
    sites.push(...list.data);
    if(list.data.length<100||page===(list.meta?.last_page??0))break;
    if(page===20)fail(502,'More than 2000 websites. Filter the account before importing.');
  }
  const installationsList=await installations(c,headers);
  const domains=readDomains?registrations.parse(await remote(c.env,'Hostinger domains',api+'domains/v1/portfolio',{headers})):[];
  const dates=new Map(domains.map(d=>[hostKey(d.domain),d.expires_at?.slice(0,10)]));
  const seen=new Set<string>();
  // Keep only the website and subscription data needed to reconcile the sites.
  const writes=[];
  for(const site of sites){
    const domain=hostKey(site.domain);
    if(!publicDomain(domain)||seen.has(domain))continue;
    seen.add(domain);
    const wordpress=installationsList.some(app=>hostKey(app.domain)===domain&&app.is_valid!==false);
    const date=dates.get(domain);
    writes.push(c.db.prepare(`INSERT INTO hostinger_sites(domain,wordpress,annual_date) VALUES(?,?,?)
      ON CONFLICT(domain) DO UPDATE SET wordpress=excluded.wordpress,annual_date=excluded.annual_date,updated_at=CURRENT_TIMESTAMP`)
      .bind(domain,+wordpress,date&&z.iso.date().safeParse(date).success?date:null));
  }
  if(!seen.size)fail(409,'Hostinger returned no sites for this token.');
  const existing=await c.db.prepare('SELECT domain FROM hostinger_sites').all<{domain:string}>();
  for(const row of existing.results)if(!seen.has(row.domain))writes.push(c.db.prepare('DELETE FROM hostinger_sites WHERE domain=?').bind(row.domain));
  if(newKey)writes.push(await saveCredential(c.env,appScope,'hostinger',c.user,newKey));
  writes.push(audit(c.db,c.b,c.user,'hostinger.sync','website',c.id,{sites:seen.size,readDomains}));
  for(let offset=0;offset<writes.length;offset+=80)await c.db.batch(writes.slice(offset,offset+80));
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
