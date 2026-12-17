import {z} from 'zod';
import type {GoogleLinked,GoogleMatches,GoogleMatch} from '../shared/google-match';
import {analyticsProperties,googleAccount,googleToken,propertyMatches,searchProperties,webStreams} from './google';
import {analytics,searchConsole} from './google-reports';
import {insertMeasurements,rangeFor} from './measurements';
import {audit,fail,isAdmin,rate,readBody,requireAccess,respond,type Session} from './policy';
import {bearer,providerMessage} from './providers';
import type {Env} from './router';
import {context,network} from './sites';
import {seal,unseal} from './vault';

const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('match'),offset:z.number().int().min(0).max(100000).default(0)}).strict(),
  z.object({action:z.literal('link'),proof:z.string().min(70).max(3000),daily:z.boolean()}).strict()
]);
const target=z.object({
  site:z.string(),business:z.string(),host:z.string(),accountId:z.string(),provider:z.enum(['ga4','gsc']),
  property:z.string().max(350),expires:z.number()
});
type Eligible={id:string;business_id:string;canonical_domain:string;ga4:number;gsc:number};
const purpose='google-match';
const batchSize=12;

// This list is restricted to a verified, active hostname owned by the current
// user. Having an editor role elsewhere must never add a cross-business match.
async function owned(db:D1Database,user:string){
  const result=await db.prepare(`SELECT w.id,w.business_id,w.canonical_domain,
    NOT EXISTS(SELECT 1 FROM site_connections c WHERE c.provider='ga4' AND c.website_id=w.id AND c.state!='disconnected') ga4,
    NOT EXISTS(SELECT 1 FROM site_connections c WHERE c.provider='gsc' AND c.website_id=w.id AND c.state!='disconnected') gsc
    FROM operational_sites w JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
    JOIN businesses b ON b.id=w.business_id AND b.organization_id='webxni' AND b.status!='archived'
    WHERE EXISTS(SELECT 1 FROM studio_memberships m JOIN users u ON u.id=m.user_id AND u.status='active'
      WHERE m.user_id=? AND m.website_id IS NULL AND ((m.role='webxni_admin' AND m.business_id IS NULL)
        OR (m.role='business_owner' AND m.business_id=w.business_id)))
    ORDER BY w.canonical_domain`).bind(user).all<Eligible>();
  return result.results.filter(s=>s.ga4||s.gsc);
}

async function discover(env:Env,user:string,offset:number):Promise<GoogleMatches>{
  const db=env.WEBXNI_DB!;
  await rate(db,'google-scan:'+user,24,600);
  const sites=await owned(db,user);
  const result:GoogleMatches={eligible:sites.length,matches:[],warnings:[],examined:0,total:0,next:null};
  if(!sites.length)return result;
  const accountId=await googleAccount(env,user);
  const headers=bearer(await googleToken(env,accountId));
  const expires=Date.now()+20*60000;
  async function suggest(s:Eligible,provider:GoogleMatch['provider'],property:string,label:string){
    const proof=await seal(env,user,purpose,{site:s.id,business:s.business_id,host:s.canonical_domain,provider,property,accountId,expires});
    result.matches.push({site:s.id,provider,property,label,proof});
  }
  if(offset===0&&sites.some(s=>s.gsc)){
    try{
      const choices=await searchProperties(env,headers);
      for(const s of sites)if(s.gsc)for(const property of choices)
        if(propertyMatches(property,s.canonical_domain))await suggest(s,'gsc',property,property);
    }catch(e){result.warnings.push(providerMessage(e));}
  }
  if(!sites.some(s=>s.ga4))return result;
  try{
    const {items,truncated}=await analyticsProperties(env,headers);
    if(truncated)result.warnings.push('Only the first 1,600 Analytics accounts were checked.');
    result.total=items.length;
    const chunk=items.slice(offset,offset+batchSize);
    result.examined=Math.min(offset+chunk.length,items.length);
    if(result.examined<items.length)result.next=result.examined;
    // Bound the number of Admin API calls per Worker request. Separate
    // permissions failures on individual properties should leave GSC usable.
    let missed=0;
    const queue=[...chunk];
    async function reader(){
      for(let pick=queue.shift();pick;pick=queue.shift()){
        const {id,name}=pick;
        try{
          const streams=await webStreams(env,headers,id);
          for(const site of sites)if(site.ga4&&streams.some(uri=>propertyMatches(uri,site.canonical_domain)))await suggest(site,'ga4',id,name);
        }catch{missed++;}
      }
    }
    await Promise.all([reader(),reader(),reader()]);
    if(missed)result.warnings.push('Could not check '+missed+' Analytics '+(missed===1?'property.':'properties.')+' Check Google permissions and API quotas.');
  }catch(e){result.warnings.push(providerMessage(e));}
  return result;
}

async function link(request:Request,env:Env,session:Session,proof:string,daily:boolean):Promise<GoogleLinked>{
  const db=env.WEBXNI_DB!,user=session.userId;
  await rate(db,'google-links:'+user,100,600);
  let selected:z.infer<typeof target>;
  try{selected=target.parse(await unseal(env,user,purpose,proof));}
  catch{fail(409,'Refresh the Google matches for this account.');}
  const {site:id,business:b,host,accountId,provider,property}=selected;
  if(Date.now()>selected.expires||accountId!==await googleAccount(env,user))fail(409,'The selected account or match expired. Refresh the list.');
  const c=await context(request,env,session,b,id);
  requireAccess(c.owner);
  network(c.site);
  if(c.site.canonical_domain!==host)fail(409,'The website domain changed. Check the new domain.');
  if(await db.prepare("SELECT 1 FROM site_connections WHERE website_id=? AND provider=? AND state!='disconnected'").bind(id,provider).first())
    fail(409,'This connection already exists. Open the website settings to change it.');
  await rate(db,'google-link:'+id+':'+provider,4,600);
  const access=await googleToken(env,accountId,c.site),headers=bearer(access);
  const valid=provider==='gsc'?propertyMatches(property,host)&&(await searchProperties(env,headers)).includes(property):
    (await webStreams(env,headers,property)).some(uri=>propertyMatches(uri,host));
  if(!valid)fail(409,'Google no longer confirms this property for the website.');
  const period=rangeFor(provider,28);
  const values=await (provider==='gsc'?searchConsole:analytics)(env,host,property,access,period);
  // Transactional first import. The scalar subquery deliberately resolves to
  // NULL (rejecting the whole batch) if the site, grant or owning role moved
  // while fetching reports. Unique constraints rule out replacing a live pair.
  const writes=[
    db.prepare("DELETE FROM site_connections WHERE website_id=? AND provider=? AND state='disconnected'").bind(id,provider),
    db.prepare(`INSERT INTO site_connections(website_id,provider,state,public_config,last_sync)
      VALUES((SELECT w.id FROM operational_sites w JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
        JOIN businesses x ON x.id=w.business_id AND x.organization_id='webxni' AND x.status!='archived'
        WHERE w.id=? AND w.business_id=? AND w.canonical_domain=? AND EXISTS(
          SELECT 1 FROM provider_accounts a JOIN users u ON u.id=a.actor AND u.status='active' JOIN studio_memberships m ON m.user_id=a.actor
          WHERE a.actor=? AND a.id=? AND a.provider='google' AND m.website_id IS NULL
            AND ((m.role='webxni_admin' AND m.business_id IS NULL) OR (m.role='business_owner' AND m.business_id=w.business_id)))),
        ?,'connected',?,CURRENT_TIMESTAMP)`).bind(id,b,host,user,accountId,provider,JSON.stringify({accountId,property})),
    insertMeasurements(db,id,provider,property,28,period,values),
    audit(db,b,user,'google.property','website',id,{provider,property,portfolio:true,daily}),
    audit(db,b,user,'metrics.sync','website',id,{provider,days:28,...period,rows:values.segments.length})
  ];
  const kind='sync-'+provider;
  if(daily){
    writes.push(db.prepare(`INSERT INTO site_schedules(id,website_id,actor_id,kind,options_json,interval_hours,next_run)
      VALUES(?,?,?,?,?,24,unixepoch()+86400)
      ON CONFLICT(website_id,kind) DO UPDATE SET actor_id=excluded.actor_id,agent_id=NULL,options_json=excluded.options_json,
      interval_hours=24,enabled=1,next_run=excluded.next_run`)
      .bind(crypto.randomUUID(),id,user,kind,JSON.stringify({kind:'sync',provider,days:28})),
      audit(db,b,user,'schedule.create','website',id,{kind,interval:24}));
  }else{
    writes.push(db.prepare("UPDATE site_schedules SET enabled=0 WHERE website_id=? AND kind=?").bind(id,kind));
  }
  try{await db.batch(writes);}catch{fail(409,'The website, permissions or connection changed during setup. Refresh the connection list.');}
  return {empty:Object.keys(values.totals).length===0,daily};
}

export async function googlePortfolio(request:Request,env:Env,session:Session){
  requireAccess(isAdmin(session)||(!session.service&&session.memberships.some(m=>m.role==='business_owner'&&m.businessId&&!m.websiteId)));
  if(!env.WEBXNI_DB)fail(503,'Database unavailable');
  const op=action.parse(await readBody(request,5000));
  return respond(op.action==='match'?await discover(env,session.userId,op.offset):await link(request,env,session,op.proof,op.daily));
}
