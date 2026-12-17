-- Preserve the original signed-off Cloudflare totals. A later operator
-- aggregate can describe only the matching report and homepage denominator.
CREATE TABLE homepage_error_evidence (
  report_id TEXT PRIMARY KEY REFERENCES cloudflare_reports(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  source_checksum TEXT NOT NULL CHECK(length(source_checksum)=64),
  counts TEXT NOT NULL CHECK(json_valid(counts) AND json_type(counts)='object'),
  checksum TEXT NOT NULL CHECK(length(checksum)=64),
  observed_at TEXT NOT NULL
);
CREATE TRIGGER homepage_report_scope BEFORE INSERT ON homepage_error_evidence
WHEN NOT EXISTS (
  SELECT 1 FROM cloudflare_reports r
    JOIN operational_sites w ON w.id=r.website_id AND w.canonical_domain=r.domain
    JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=r.domain
    JOIN json_each(r.report,'$.routes.pages') j ON json_extract(j.value,'$.path')='/'
  WHERE r.id=NEW.report_id AND r.website_id=NEW.website_id AND r.origin='operator'
    AND r.checksum=NEW.source_checksum AND r.period_days IN (7,28)
    AND json_extract(j.value,'$.requests')=json_extract(NEW.counts,'$.requests')
    AND json_extract(j.value,'$.serverErrors')=json_extract(NEW.counts,'$.serverErrors')
    AND r.starts=json_extract(NEW.counts,'$.starts') AND r.ends=json_extract(NEW.counts,'$.ends')
    AND r.hosts=json_extract(NEW.counts,'$.hosts'))
BEGIN SELECT RAISE(ABORT,'Homepage measurement changed'); END;
CREATE TRIGGER immutable_homepage_counts BEFORE UPDATE ON homepage_error_evidence
BEGIN SELECT RAISE(ABORT,'Homepage measurements are immutable'); END;
