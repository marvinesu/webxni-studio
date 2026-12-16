-- Lab evidence is an observation by an authenticated reporter. It is never
-- field data or a trusted instruction, and contains no HTML or URLs with queries.
CREATE TABLE browser_reports(
 id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id), path TEXT NOT NULL,
 device TEXT NOT NULL CHECK(device IN ('desktop','mobile')), captured_at TEXT NOT NULL,
 agent_id TEXT REFERENCES site_agents(id), actor TEXT NOT NULL, content_sha256 TEXT NOT NULL,
 body TEXT NOT NULL CHECK(json_valid(body)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(website_id,content_sha256)
);
CREATE INDEX browser_report_latest ON browser_reports(website_id,path,device,captured_at DESC);
CREATE TRIGGER browser_site_enabled BEFORE INSERT ON browser_reports
WHEN NOT EXISTS(SELECT 1 FROM operational_sites w JOIN site_permissions s ON s.website_id=w.id AND s.authorized_host=w.canonical_domain
 WHERE w.id=NEW.website_id) OR (NEW.agent_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM site_agents a WHERE a.id=NEW.agent_id AND a.state='active' AND a.website_id=NEW.website_id AND a.expires_at>unixepoch()))
BEGIN SELECT RAISE(ABORT,'Browser reporting is unavailable'); END;
