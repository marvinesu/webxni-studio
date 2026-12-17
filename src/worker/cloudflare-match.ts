import {z} from 'zod';
import type {ZoneMatches} from '../shared/cloudflare';
import {activeZones,scopeHosts,zoneNames} from './cloudflare-data';
import {linkCloudflare,zoneEpoch} from './cloudflare';
import {fail,isAdmin,rate,readBody,requireAccess,respond,type Session} from './policy';
import type {Env} from './router';
import {context} from './sites';
import {seal,unseal} from './vault';

const purpose='cloudflare-match';
const token=z.string().trim().min(12).max(1024).regex(/^[\x21-\x7E]+$/);
const input=z.discriminatedUnion('action',[
  z.object({action:z.literal('match'),key:token}).strict(),
  z.object({action:z.literal('link'),proof:z.string().max(5000).regex(/^1\.[\w-]{16}\.[\w-]{40,}$/),
    site:z.string().max(150),hosts:z.array(z.string().max(253)).min(1).max(2),daily:z.boolean()}).strict()
]);
const match=z.object({site:z.string(),business:z.string(),key:token,epoch:z.string(),hosts:z.array(z.string()),
  zone:z.string(),account:z.string(),expires:z.number()});
type SiteRow={id:string;business_id:string;domain:string;aliases:string;epoch:string};

// One token can cover multiple businesses. Cross-site matching is available
// only to a Studio administrator. Other owners use the single-site connector.
async function discover(env:Env,user:string,key:string):Promise<ZoneMatches>{
  const db=env.WEBXNI_DB!;
  await rate(db,'zone-scan:'+user,8,600);
  const eligible=await db.prepare(`SELECT w.id,w.business_id,w.canonical_domain domain,coalesce(i.aliases,'[]') aliases,${zoneEpoch} epoch
    FROM operational_sites w
    JOIN businesses b ON b.id=w.business_id AND b.organization_id='webxni' AND b.status!='archived'
    JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
    LEFT JOIN site_inventory i ON i.website_id=w.id
    WHERE NOT EXISTS(SELECT 1 FROM site_connections c WHERE c.website_id=w.id AND c.provider='cloudflare' AND c.state!='disconnected')
    ORDER BY w.canonical_domain`).all<SiteRow>();
  const {zones,truncated}=eligible.results.length?await activeZones(env,key):{zones:[],truncated:false};
  const expires=Date.now()+20*60_000;
  const result:ZoneMatches={matches:[],eligible:eligible.results.length,expires,truncated};
  for(const r of eligible.results){
    const hosts=scopeHosts(r.domain,JSON.parse(r.aliases));
    const candidates=zoneNames(r.domain).map(name=>zones.filter(z=>z.name===name)).find(rows=>rows.length);
    if(candidates?.length!==1)continue;
    const zone=candidates[0];
    // Short-lived encrypted selection. No global token, unrelated zones or
    // individual provider account identifiers in the clear in the browser.
    const proof=await seal(env,user,purpose,{key,site:r.id,business:r.business_id,epoch:r.epoch,hosts,
      zone:zone.id,account:zone.account.id,expires});
    result.matches.push({site:r.id,zoneName:zone.name,hosts,proof});
  }
  return result;
}

export async function cloudflarePortfolio(request:Request,env:Env,session:Session){
  requireAccess(isAdmin(session));
  const db=env.WEBXNI_DB;
  if(!db)fail(503,'Database unavailable');
  const action=input.parse(await readBody(request,7000));
  if(action.action==='match')return respond(await discover(env,session.userId,action.key));
  await rate(db,'zone-link:'+session.userId,100,600);
  let selected:z.infer<typeof match>;
  try{selected=match.parse(await unseal(env,session.userId,purpose,action.proof));}
  catch{fail(409,'Check the Cloudflare zones again for this account.');}
  const {site,business,key,...choice}=selected;
  if(selected.expires<=Date.now()||site!==action.site||JSON.stringify(selected.hosts)!==JSON.stringify(action.hosts))
    fail(409,'This selection expired or changed. Check the Cloudflare zones again.');
  const c=await context(request,env,session,business,site);
  return respond(await linkCloudflare(c,key,{...choice,daily:action.daily}));
}
