import {type ModelProvider,modelName} from '../shared/agency';
import {fail} from './policy';
import {unseal} from './vault';
import type {SiteContext} from './sites';
import type {JobRow} from './agent-policy';

// For owner UI affordances only. Bind the current user ID. The reservation
// below rechecks credentials and the exact model before any external call.
export const sharedModelManaged=`EXISTS(SELECT 1 FROM shared_model_grants g JOIN shared_models m ON m.generation=g.generation
      JOIN agency_admins a ON a.id=m.owner_id JOIN verified_agency_sites w ON w.id=g.website_id
      WHERE g.website_id=s.website_id AND g.provider=s.provider AND a.id=? AND m.generation=json_extract(s.public_config,'$.generation')
        AND g.business_id=w.business_id AND g.domain=w.canonical_domain)`;

// Evaluate actor, site, exact provider, current credential, lease and selected
// profile in one statement. Repeat this check atomically when reserving a call.
// A business owner can use a private connection. Shared usage is reserved for
// its administrator or a scoped agent issued by that administrator after linking.
const access=`SELECT k.sealed,k.scope,c.public_config,json_extract(c.public_config,'$.model') model,
  m.generation,CASE WHEN m.generation IS NULL THEN json_extract(c.public_config,'$.dailyRuns') ELSE m.daily_limit END cap
  FROM agent_runs j JOIN operational_sites w ON w.id=j.website_id
  JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
  JOIN assistant_profiles a ON a.website_id=w.id AND a.enabled=1
  JOIN site_connections c ON c.website_id=w.id AND c.provider=json_extract(a.config_json,'$.provider') AND c.state='connected'
  LEFT JOIN shared_models m ON m.provider=c.provider AND m.generation=json_extract(c.public_config,'$.generation')
  LEFT JOIN shared_model_grants g ON g.generation=m.generation AND g.website_id=w.id AND g.business_id=w.business_id
    AND g.provider=m.provider AND g.domain=w.canonical_domain
  JOIN site_credentials k ON k.scope=CASE WHEN m.generation IS NULL THEN w.id ELSE '@model:'||m.generation END AND k.provider=c.provider
  WHERE j.id=? AND j.kind='assist' AND j.lease_key=? AND j.state='running' AND j.lease_until>unixepoch() AND w.id=? AND w.business_id=?
    AND w.canonical_domain=? AND c.provider=? AND (
      (json_extract(c.public_config,'$.shared') IS NULL AND m.generation IS NULL AND json_extract(c.public_config,'$.dailyRuns') BETWEEN 1 AND 25)
      OR (json_extract(c.public_config,'$.shared')=1 AND m.generation=g.generation AND m.owner_id=k.updated_by
        AND m.model=json_extract(c.public_config,'$.model') AND EXISTS(SELECT 1 FROM agency_admins WHERE id=m.owner_id)
        AND EXISTS(SELECT 1 FROM verified_agency_sites WHERE id=w.id) AND (
          (j.agent_id IS NULL AND j.requested_by=m.owner_id) OR EXISTS(
            SELECT 1 FROM site_agents sa WHERE sa.id=j.agent_id AND sa.created_by=m.owner_id AND sa.website_id=w.id
            AND sa.state='active' AND sa.expires_at>unixepoch()
            AND EXISTS(SELECT 1 FROM shared_agent_grants ag WHERE ag.agent_id=sa.id AND ag.generation=m.generation
              AND ag.provider=m.provider AND ag.website_id=w.id)
            AND EXISTS(SELECT 1 FROM json_each(sa.scopes_json) WHERE value='model:run')))))`;
type Access={sealed:string;scope:string;model:string;generation:string|null;public_config:string;cap:number|null};
export async function modelAccess(c:SiteContext,job:JobRow,provider:ModelProvider){
  const {env,db,id}=c;
  const bind=[job.id,job.lease_key,id,c.b,c.site.canonical_domain,provider];
  const row=await db.prepare(access).bind(...bind).first<Access>();
  if(!row)fail(409,'Verify the selected model. A shared connection requires its administrator or a separately authorized agent.');
  const model=modelName.parse(row.model);
  const key=await unseal<string>(env,row.scope,provider,row.sealed);
  const current=`SELECT * FROM (${access}) WHERE sealed=? AND public_config=?`;
  const checks=[...bind,row.sealed,row.public_config];
  async function reserve(){
    const usageId=crypto.randomUUID();
    const reservation=await db.prepare(`INSERT INTO model_usage(id,website_id,run_id,provider,model,generation)
      SELECT ?,?,?,?,model,generation FROM (${current}) x
      WHERE NOT EXISTS(SELECT 1 FROM model_usage WHERE run_id=?) AND
        (x.cap IS NULL OR (SELECT COUNT(*) FROM model_usage u WHERE u.provider=? AND u.request_day=date('now')
          AND ((x.generation IS NULL AND u.website_id=?)
            OR (x.generation IS NOT NULL AND u.generation=x.generation)))<x.cap) RETURNING id`)
      .bind(usageId,id,job.id,provider,...checks,job.id,provider,id).first();
    if(!reservation)fail(409,'Daily model budget reached, access changed or this run already reserved a call. Review usage before retrying.');
    return usageId;
  }
  async function confirm(){
    if(!await db.prepare(current).bind(...checks).first())fail(409,'Model access changed during this run.');
  }
  return {model,key,reserve,confirm};
}
