import {auditPage} from './audit-site';
import {siteQuery,type Site} from './sites';
import type { Env } from './router';

export interface OptimizerEnv {
  WEBXNI_DB?: D1Database;
}

type Category = 'technical' | 'content' | 'structured_data' | 'ai_visibility';
type Severity = 'critical' | 'warning' | 'opportunity';

export type SeoInsight = {
  id: string;
  websiteId: string;
  websiteName: string;
  domain: string;
  score: number;
  category: Category;
  severity: Severity;
  title: string;
  recommendation: string;
  evidence: string;
  checkedAt: string;
};

export async function getSeoInsights(env: OptimizerEnv, businessId: string): Promise<SeoInsight[]> {
  if (!env.WEBXNI_DB) return [];
  const result = await env.WEBXNI_DB.prepare(
    `SELECT r.id, r.website_id, w.name AS website_name, w.canonical_domain, a.score,
            r.category, r.severity, r.title, r.recommendation, r.evidence, a.checked_at
     FROM seo_recommendations r
     JOIN websites w ON w.id = r.website_id
     JOIN seo_audits a ON a.id = r.audit_id
     WHERE w.business_id = ? AND w.status!='archived' AND r.status = 'open'
     ORDER BY CASE r.severity WHEN 'critical' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END,
              r.updated_at DESC
     LIMIT 30`,
  ).bind(businessId).all<{
    id: string; website_id: string; website_name: string; canonical_domain: string; score: number;
    category: Category; severity: Severity; title: string; recommendation: string; evidence: string; checked_at: string;
  }>();
  return result.results.map((row) => ({
    id: row.id,
    websiteId: row.website_id,
    websiteName: row.website_name,
    domain: row.canonical_domain,
    score: row.score,
    category: row.category,
    severity: row.severity,
    title: row.title,
    recommendation: row.recommendation,
    evidence: row.evidence,
    checkedAt: row.checked_at,
  }));
}


export async function runSeoAudits(env: Env, options: {businessId?:string;runType:'manual'|'scheduled'}) {
  const db=env.WEBXNI_DB;
  if(!db)throw Error('SEO storage unavailable');
  const rows=await db.prepare(siteQuery+" WHERE w.status='active' AND (? IS NULL OR w.business_id=?) ORDER BY w.id")
    .bind(options.businessId??null,options.businessId??null).all<Site>();
  let websitesChecked=0,findingsCreated=0;
  const failures:string[]=[];
  const runId=crypto.randomUUID();
  for(const site of rows.results.filter(row=>row.enabled&&row.authorized)) {
    try{
      const report=await auditPage(env,site,'/',options.runType);
      websitesChecked++;
      findingsCreated+=report.findings.length;
    }catch{
      failures.push(site.id);
    }
  }
  if(failures.length)await db.prepare("INSERT INTO optimization_runs(id,run_type,business_id,status,details_json,completed_at) VALUES(?,?,?,'failed',?,CURRENT_TIMESTAMP)")
    .bind(runId,options.runType,options.businessId??null,JSON.stringify({failures})).run();
  return {runId,websitesChecked,findingsCreated,failures};
}
