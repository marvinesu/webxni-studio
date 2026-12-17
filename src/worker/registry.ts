import {z} from 'zod';
import type {Env} from './router';
import {audit,fail,rate,readBody,requireAccess,respond} from './policy';
import {remote} from './providers';
import {network,type SiteContext} from './sites';
import {publicDomain} from './public-site';

// IANA RDAP DNS bootstrap, 17 December 2026. Support known single-label
// registries only. Never follow an RDAP entity link or a registrar redirect.
const providers:Record<string,string>={
  com:'https://rdap.verisign.com/com/v1/domain/',
  org:'https://rdap.publicinterestregistry.org/rdap/domain/',
};
export function registryUrl(host:string){
  const parts=host.split('.');
  if(!publicDomain(host)||parts.length!==2||!Object.hasOwn(providers,parts[1]))return null;
  return providers[parts[1]]+host;
}
export async function registrationDate(env:Env,host:string){
  const source=registryUrl(host);
  if(!source)fail(400,'Check the expiration date with your registrar and enter it manually.');
  const response=await remote(env,'Domain registry',source,{headers:{accept:'application/rdap+json, application/json'}},160000);
  const info=z.object({objectClassName:z.literal('domain'),ldhName:z.string(),
    events:z.array(z.object({eventAction:z.string(),eventDate:z.string()})).max(100)}).safeParse(response);
  if(!info.success||info.data.ldhName.toLowerCase()!==host)fail(502,'The registry returned an unexpected domain.');
  const expiration=info.data.events.filter(row=>row.eventAction==='expiration');
  const value=z.iso.datetime({offset:true}).safeParse(expiration[0]?.eventDate);
  if(expiration.length!==1||!value.success)fail(409,'The registry could not confirm one expiration date. Check with the registrar.');
  const expiresOn=new Date(value.data).toISOString().slice(0,10);
  if(expiresOn<'2000-01-01'||expiresOn>='2200-01-01')fail(409,'Verify the date with the registrar.');
  return {registeredDomain:host,source,expiresOn,checkedAt:new Date().toISOString()};
}
export async function registryLookup(c:SiteContext){
  requireAccess(c.owner);
  network(c.site);
  z.object({action:z.literal('check')}).strict().parse(await readBody(c.request,512));
  const host=c.site.canonical_domain;
  // A DNS grant for a subdomain alone does not grant access to the parent.
  const root=host.split('.').slice(-2).join('.');
  if(host!==root&&!await c.db.prepare(`SELECT 1 FROM operational_sites w JOIN site_permissions p
    ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
    WHERE w.business_id=? AND w.canonical_domain=?`).bind(c.b,root).first())
    fail(409,'Confirm the parent domain with the registrar and enter the renewal date manually.');
  await rate(c.db,'registry:'+root,4,86400);
  const row=await registrationDate(c.env,root);
  const result=await c.db.batch([c.db.prepare(`INSERT INTO registry_checks(website_id,domain,registered_domain,expires_on,checked_at,source)
    SELECT w.id,w.canonical_domain,?,?,?,? FROM operational_sites w JOIN site_permissions p
      ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
    WHERE w.id=? AND w.business_id=? AND w.canonical_domain=?
    ON CONFLICT(website_id) DO UPDATE SET domain=excluded.domain,registered_domain=excluded.registered_domain,expires_on=excluded.expires_on,
    checked_at=excluded.checked_at,source=excluded.source`)
    .bind(root,row.expiresOn,row.checkedAt,row.source,c.id,c.b,host),
    audit(c.db,c.b,c.user,'domain.registry','website',c.id,{registeredDomain:root,expiresOn:row.expiresOn})]);
  if(!result[0].meta.changes)fail(409,'The site changed. Reopen Settings.');
  return respond(row);
}
