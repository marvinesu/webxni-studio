import {audit,fail} from './policy';

type Requester={business:string;actor:string;actorType?:'system'|'user'};
type Onboarding={id:string;name:string;canonical_domain:string;repository_full_name:string|null;production_branch:string;adapter:string;state:string};
export type NewWebsite={name:string;canonicalDomain:string;repository:string|null;productionBranch:string;adapter:string};

const duplicate=`SELECT 1 FROM websites w LEFT JOIN site_inventory i ON w.id=i.website_id
    WHERE lower(w.canonical_domain) IN (?,?) OR EXISTS (SELECT 1 FROM json_each(i.aliases) a WHERE lower(a.value) IN (?,?)) LIMIT 1`;
function aliases(domain:string){
  const root=domain.toLowerCase().replace(/^www\./,'');
  return [root,'www.'+root,root,'www.'+root];
}
async function ensureDistinct(db:D1Database,domain:string){
  const found=await db.prepare(duplicate).bind(...aliases(domain)).first();
  if(found)fail(409,'An existing site owns this domain or alias. Check the website directory, including trash.');
}
export async function onboardingDraft(db:D1Database,by:Requester,data:NewWebsite){
  const {name,canonicalDomain,repository,productionBranch,adapter}=data;
  await ensureDistinct(db,canonicalDomain);
  const id=crypto.randomUUID();
  try{
    await db.batch([
      db.prepare(`INSERT INTO website_onboarding_drafts(id,business_id,name,canonical_domain,repository_full_name,production_branch,adapter,created_by)
        VALUES(?,?,?,?,?,?,?,?)`).bind(id,by.business,name,canonicalDomain,repository,productionBranch,adapter,by.actor),
      audit(db,by.business,by.actor,'onboarding.create','website_onboarding',id,{canonicalDomain,repository},by.actorType)
    ]);
  }catch{fail(409,'This domain already has an onboarding record');}
  return id;
}
export async function transitionOnboarding(db:D1Database,by:Requester,id:string,action:string){
  const row=await db.prepare(`SELECT id,name,canonical_domain,repository_full_name,production_branch,adapter,state
    FROM website_onboarding_drafts WHERE id=? AND business_id=?`).bind(id,by.business).first<Onboarding>();
  if(!row)fail(404,'Onboarding draft not found');
  if(action==='approve'){
    if(row.state!=='draft')fail(409,'Only a draft can be approved');
    await ensureDistinct(db,row.canonical_domain);
    const result=await db.batch([
      db.prepare(`UPDATE website_onboarding_drafts SET state='approved',approved_by=?,approved_at=CURRENT_TIMESTAMP,
        updated_at=CURRENT_TIMESTAMP WHERE id=? AND business_id=? AND state='draft'`).bind(by.actor,id,by.business),
      db.prepare(`INSERT INTO audit_events(id,organization_id,business_id,actor_id,actor_type,action,target_type,target_id)
        SELECT ?,'webxni',?,?,?,'onboarding.approve','website_onboarding',? WHERE changes()=1`)
       .bind(crypto.randomUUID(),by.business,by.actor,by.actorType??'user',id)]);
    if(!result[0].meta.changes)fail(409,'The draft has changed.');
    return null;
  }
  if(action!=='register'||row.state!=='approved')fail(409,'Approve this onboarding draft before registration');
  if(!row.repository_full_name&&row.adapter!=='custom')fail(409,'A repository is required for this adapter');
  await ensureDistinct(db,row.canonical_domain);
  const websiteId=by.business+'-'+crypto.randomUUID().slice(0,8);
  try{
    await db.batch([
      db.prepare(`INSERT INTO websites (id,business_id,name,canonical_domain,repository_full_name,production_branch,adapter,status)
        SELECT ?,business_id,name,canonical_domain,coalesce(repository_full_name,''),production_branch,adapter,'setup'
        FROM website_onboarding_drafts WHERE business_id=? AND id=? AND state='approved' AND approved_by IS NOT NULL
        AND NOT EXISTS(${duplicate})`)
        .bind(websiteId,by.business,id,...aliases(row.canonical_domain)),
      db.prepare(`UPDATE website_onboarding_drafts SET state='registered',website_id=?,updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND business_id=? AND state='approved'`).bind(websiteId,id,by.business),
      db.prepare(`INSERT INTO site_inventory(website_id,platform,notes) VALUES(?,?,'Registered by onboarding. Verify domain ownership and connect a compatible adapter.')`)
        .bind(websiteId,row.repository_full_name?'repository':'unconfirmed'),
      audit(db,by.business,by.actor,'onboarding.register','website',websiteId,{onboardingId:id,repository:row.repository_full_name},by.actorType)
    ]);
  }catch{fail(409,'Website registration conflicted with an existing domain or identifier');}
  return websiteId;
}
