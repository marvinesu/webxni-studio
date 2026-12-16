export interface OptimizerEnv {
  WEBXNI_DB?: D1Database;
}

type WebsiteRow = {
  id: string;
  business_id: string;
  name: string;
  canonical_domain: string;
};

type Category = 'technical' | 'content' | 'structured_data' | 'ai_visibility';
type Severity = 'critical' | 'warning' | 'opportunity';

type Finding = {
  code: string;
  category: Category;
  severity: Severity;
  title: string;
  recommendation: string;
  evidence: string;
  deduction: number;
};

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

const matchContent = (html: string, expression: RegExp) =>
  html.match(expression)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';

async function fetchText(url: string) {
  const response = await fetch(url, {
    headers: { 'user-agent': 'WebXNI-Studio-Optimizer/1.0 (+https://webxni.com)' },
    signal: AbortSignal.timeout(12_000),
  });
  const text = (await response.text()).slice(0, 750_000);
  return { response, text, contentType: response.headers.get('content-type') ?? '' };
}

async function inspectWebsite(website: WebsiteRow) {
  const findings: Finding[] = [];
  const origin = `https://${website.canonical_domain}`;
  let status = 0;
  let title = '';
  let description = '';
  let canonical = '';
  let html = '';

  const add = (finding: Finding) => findings.push(finding);

  try {
    const home = await fetchText(`${origin}/`);
    status = home.response.status;
    html = home.text;
    if (!home.response.ok) {
      add({ code: 'homepage-status', category: 'technical', severity: 'critical', title: 'Homepage is not returning 200', recommendation: 'Restore a successful homepage response and verify redirects, origin health and deployment routes.', evidence: `Observed HTTP ${status}.`, deduction: 35 });
    }
  } catch (error) {
    add({ code: 'homepage-unreachable', category: 'technical', severity: 'critical', title: 'Homepage could not be checked', recommendation: 'Verify DNS, TLS, Worker routes and origin availability.', evidence: error instanceof Error ? error.message.slice(0, 180) : 'Fetch failed.', deduction: 45 });
  }

  if (html) {
    title = matchContent(html, /<title[^>]*>([\s\S]*?)<\/title>/i);
    description = matchContent(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["'][^>]*>/i)
      || matchContent(html, /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["'][^>]*>/i);
    canonical = matchContent(html, /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["'][^>]*>/i)
      || matchContent(html, /<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["'][^>]*>/i);

    if (!title) add({ code: 'missing-title', category: 'technical', severity: 'warning', title: 'Homepage title is missing', recommendation: 'Add a concise, unique title describing the business, primary service and market.', evidence: 'No <title> value was detected.', deduction: 12 });
    if (!description) add({ code: 'missing-description', category: 'content', severity: 'warning', title: 'Meta description is missing', recommendation: 'Add a useful description that matches the page intent and primary conversion action.', evidence: 'No meta description was detected.', deduction: 8 });
    if (!canonical) add({ code: 'missing-canonical', category: 'technical', severity: 'warning', title: 'Canonical URL is missing', recommendation: 'Declare the preferred HTTPS homepage URL with a canonical link.', evidence: 'No rel=canonical link was detected.', deduction: 10 });
    if (!/<h1\b[^>]*>[\s\S]*?<\/h1>/i.test(html)) add({ code: 'missing-h1', category: 'content', severity: 'warning', title: 'Primary heading is missing', recommendation: 'Add one clear H1 that states the business or primary service in natural language.', evidence: 'No non-empty H1 was detected.', deduction: 8 });
    if (!/<html\b[^>]*\blang=["'][^"']+["']/i.test(html)) add({ code: 'missing-language', category: 'technical', severity: 'opportunity', title: 'Document language is not declared', recommendation: 'Set the HTML lang attribute so browsers, assistive technology and agents interpret the content correctly.', evidence: 'The html element has no lang attribute.', deduction: 3 });
    if (!/<main\b/i.test(html)) add({ code: 'missing-main-landmark', category: 'ai_visibility', severity: 'opportunity', title: 'Main content landmark is missing', recommendation: 'Wrap the primary content in a semantic main element and keep headings in a logical hierarchy.', evidence: 'No <main> element was detected.', deduction: 2 });
    if (!/<script[^>]+type=["']application\/ld\+json["'][^>]*>/i.test(html)) add({ code: 'missing-jsonld', category: 'structured_data', severity: 'warning', title: 'Structured data is missing', recommendation: 'Add valid JSON-LD for the organization or local business, services, breadcrumbs and relevant page entities.', evidence: 'No application/ld+json block was detected.', deduction: 15 });
    else if (!/"@type"\s*:\s*"(?:LocalBusiness|Organization|ProfessionalService|HomeAndConstructionBusiness|Locksmith)"/i.test(html)) add({ code: 'weak-entity-schema', category: 'structured_data', severity: 'opportunity', title: 'Business entity schema can be clearer', recommendation: 'Connect the site to a stable Organization or LocalBusiness entity with name, URL, telephone, address/service area and sameAs profiles.', evidence: 'JSON-LD exists, but a primary business entity type was not detected on the homepage.', deduction: 3 });
    if (!/<meta[^>]+property=["']og:title["']/i.test(html)) add({ code: 'missing-open-graph', category: 'content', severity: 'opportunity', title: 'Social preview metadata is incomplete', recommendation: 'Add Open Graph title, description, URL and image values that match the canonical page.', evidence: 'og:title was not detected.', deduction: 2 });
    if (/<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(html)) add({ code: 'homepage-noindex', category: 'technical', severity: 'critical', title: 'Homepage is marked noindex', recommendation: 'Remove noindex from the canonical production homepage unless exclusion is intentional.', evidence: 'A robots meta tag includes noindex.', deduction: 35 });
  }

  const [robotsResult, llmsResult] = await Promise.allSettled([
    fetchText(`${origin}/robots.txt`),
    fetchText(`${origin}/llms.txt`),
  ]);
  if (robotsResult.status === 'rejected' || !robotsResult.value.response.ok || !/(user-agent|sitemap):/i.test(robotsResult.value.text)) {
    add({ code: 'robots-unavailable', category: 'technical', severity: 'warning', title: 'robots.txt is unavailable', recommendation: 'Publish a valid robots.txt and reference the canonical sitemap.', evidence: 'robots.txt did not return a successful response.', deduction: 8 });
  } else {
    const robots = robotsResult.value.text;
    if (!/^sitemap:\s*https?:\/\//im.test(robots)) add({ code: 'robots-missing-sitemap', category: 'technical', severity: 'warning', title: 'robots.txt does not reference a sitemap', recommendation: 'Add the canonical XML sitemap URL to robots.txt and submit it to Search Console.', evidence: 'No Sitemap directive was detected.', deduction: 7 });
    if (!/(GPTBot|ClaudeBot|PerplexityBot|Google-Extended)/i.test(robots)) add({ code: 'ai-crawler-policy', category: 'ai_visibility', severity: 'opportunity', title: 'AI crawler policy is implicit', recommendation: 'Choose and document an explicit policy for major AI crawlers in robots.txt based on the business content strategy.', evidence: 'No named AI crawler directive was detected. This is a governance recommendation, not a ranking requirement.', deduction: 0 });
  }
  if (llmsResult.status === 'rejected' || !llmsResult.value.response.ok || /text\/html/i.test(llmsResult.value.contentType) || /^\s*<!doctype html/i.test(llmsResult.value.text)) {
    add({ code: 'llms-txt-opportunity', category: 'ai_visibility', severity: 'opportunity', title: 'Optional llms.txt summary is not published', recommendation: 'Consider a concise llms.txt that points agents to authoritative business, service, location and contact pages. Treat it as an emerging convention, not a search requirement.', evidence: 'No successful /llms.txt response was observed.', deduction: 0 });
  }

  const score = Math.max(0, 100 - findings.reduce((sum, finding) => sum + finding.deduction, 0));
  return { score, findings, summary: { status, title, description, canonical } };
}

export async function getSeoInsights(env: OptimizerEnv, businessId: string): Promise<SeoInsight[]> {
  if (!env.WEBXNI_DB) return [];
  const result = await env.WEBXNI_DB.prepare(
    `SELECT r.id, r.website_id, w.name AS website_name, w.canonical_domain, a.score,
            r.category, r.severity, r.title, r.recommendation, r.evidence, a.checked_at
     FROM seo_recommendations r
     JOIN websites w ON w.id = r.website_id
     JOIN seo_audits a ON a.id = r.audit_id
     WHERE w.business_id = ? AND r.status = 'open'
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

export async function runSeoAudits(env: OptimizerEnv, options: { businessId?: string; runType: 'manual' | 'scheduled' }) {
  if (!env.WEBXNI_DB) throw new Error('SEO storage unavailable');
  const runId = crypto.randomUUID();
  await env.WEBXNI_DB.prepare(
    `INSERT INTO optimization_runs (id, run_type, business_id, status)
     VALUES (?, ?, ?, 'running')`,
  ).bind(runId, options.runType, options.businessId ?? null).run();

  const websites = await env.WEBXNI_DB.prepare(
    `SELECT id, business_id, name, canonical_domain
     FROM operational_sites w
     WHERE EXISTS(SELECT 1 FROM site_permissions p WHERE p.website_id=w.id AND p.authorized_host=w.canonical_domain)
     AND status = 'active' AND (? IS NULL OR business_id = ?)
     ORDER BY id`,
  ).bind(options.businessId ?? null, options.businessId ?? null).all<WebsiteRow>();

  let findingCount = 0;
  try {
    for (const website of websites.results) {
      const auditId = crypto.randomUUID();
      const audit = await inspectWebsite(website);
      findingCount += audit.findings.length;
      const statements = [
        env.WEBXNI_DB.prepare(
          `INSERT INTO seo_audits (id, run_id, website_id, status, score, summary_json)
           VALUES (?, ?, ?, 'completed', ?, ?)`,
        ).bind(auditId, runId, website.id, audit.score, JSON.stringify(audit.summary)),
        env.WEBXNI_DB.prepare(
          `UPDATE seo_recommendations SET status = 'resolved', updated_at = CURRENT_TIMESTAMP
           WHERE website_id = ? AND status = 'open'`,
        ).bind(website.id),
        ...audit.findings.map((finding) => env.WEBXNI_DB!.prepare(
          `INSERT INTO seo_recommendations
           (id, website_id, audit_id, code, category, severity, title, recommendation, evidence, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')
           ON CONFLICT (website_id, code) DO UPDATE SET
             audit_id = excluded.audit_id,
             category = excluded.category,
             severity = excluded.severity,
             title = excluded.title,
             recommendation = excluded.recommendation,
             evidence = excluded.evidence,
             status = 'open',
             updated_at = CURRENT_TIMESTAMP`,
        ).bind(crypto.randomUUID(), website.id, auditId, finding.code, finding.category, finding.severity, finding.title, finding.recommendation, finding.evidence)),
      ];
      await env.WEBXNI_DB.batch(statements);
    }
    await env.WEBXNI_DB.prepare(
      `UPDATE optimization_runs
       SET status = 'completed', websites_checked = ?, findings_created = ?, completed_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).bind(websites.results.length, findingCount, runId).run();
  } catch (error) {
    await env.WEBXNI_DB.prepare(
      `UPDATE optimization_runs SET status = 'failed', details_json = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?`,
    ).bind(JSON.stringify({ error: error instanceof Error ? error.message.slice(0, 300) : 'Unknown error' }), runId).run();
    throw error;
  }

  return { runId, websitesChecked: websites.results.length, findingsCreated: findingCount };
}
