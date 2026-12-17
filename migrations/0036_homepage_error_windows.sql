-- Independent, dated operator observations alongside the original report.
-- Incomplete or mismatched observations must never replace provider totals.
CREATE TABLE homepage_error_windows (
  report_id TEXT PRIMARY KEY REFERENCES cloudflare_reports(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  source_checksum TEXT NOT NULL CHECK(length(source_checksum)=64),
  code_checksum TEXT NOT NULL CHECK(length(code_checksum)=64),
  payload TEXT NOT NULL CHECK(length(payload)<=240000 AND json_valid(payload) AND json_type(payload)='object'),
  checksum TEXT NOT NULL CHECK(length(checksum)=64),
  observed_at TEXT NOT NULL
);
CREATE TRIGGER homepage_window_scope BEFORE INSERT ON homepage_error_windows
WHEN NOT EXISTS (
  SELECT 1 FROM cloudflare_reports r
    JOIN operational_sites w ON w.id=r.website_id AND w.canonical_domain=r.domain
    JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=r.domain
    JOIN homepage_error_evidence e ON e.website_id=w.id AND e.report_id=r.id AND e.source_checksum=r.checksum
    JOIN json_each(r.report,'$.routes.pages') j ON json_extract(j.value,'$.path')='/'
  WHERE r.period_days=7 AND r.origin='operator' AND r.id=NEW.report_id AND r.website_id=NEW.website_id
    AND r.checksum=NEW.source_checksum AND e.checksum=NEW.code_checksum
    AND r.starts=json_extract(NEW.payload,'$.starts') AND r.ends=json_extract(NEW.payload,'$.ends')
    AND r.hosts=json_extract(NEW.payload,'$.hosts')
    AND NEW.observed_at=json_extract(NEW.payload,'$.observedAt')
    AND json_extract(j.value,'$.requests')=json_extract(NEW.payload,'$.requests')
    AND json_extract(j.value,'$.serverErrors')=json_extract(NEW.payload,'$.serverErrors')
    AND json_array_length(NEW.payload,'$.minutes') BETWEEN 1 AND 1120
    AND (SELECT sum(json_extract(value,'$.count')) FROM json_each(NEW.payload,'$.minutes'))=json_extract(j.value,'$.serverErrors')
)
BEGIN SELECT RAISE(ABORT,'Homepage error windows require matching evidence'); END;
CREATE TRIGGER immutable_homepage_windows BEFORE UPDATE ON homepage_error_windows
BEGIN SELECT RAISE(ABORT,'Homepage error windows are immutable'); END;
