-- Local MCP output is operator-reviewed history, never a live integration
-- grant. No sessions, recording links or OAuth material are stored.
CREATE TABLE clarity_snapshots (
 id TEXT PRIMARY KEY,website_id TEXT NOT NULL REFERENCES websites(id),
 business_id TEXT NOT NULL REFERENCES businesses(id),domain TEXT NOT NULL,
 project TEXT NOT NULL COLLATE NOCASE,starts TEXT NOT NULL,ends TEXT NOT NULL,
 captured TEXT NOT NULL,version TEXT NOT NULL,body TEXT NOT NULL CHECK(json_valid(body)),
 checksum TEXT NOT NULL,imported_by TEXT NOT NULL REFERENCES users(id),
 imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(website_id,starts,ends)
);
CREATE INDEX clarity_snapshot_project ON clarity_snapshots(project);
CREATE TRIGGER match_clarity_site BEFORE INSERT ON clarity_snapshots
WHEN NOT EXISTS (SELECT 1 FROM verified_agency_sites w JOIN agency_admins a ON a.id=NEW.imported_by
  WHERE w.id=NEW.website_id AND w.business_id=NEW.business_id AND w.canonical_domain=NEW.domain)
 OR EXISTS(SELECT 1 FROM clarity_snapshots r WHERE (r.project=NEW.project AND r.website_id<>NEW.website_id)
    OR (r.website_id=NEW.website_id AND (r.domain<>NEW.domain OR r.business_id<>NEW.business_id OR r.project<>NEW.project)))
 OR EXISTS(SELECT 1 FROM site_connections c WHERE c.provider='clarity' AND c.state!='disconnected'
   AND ((c.website_id=NEW.website_id AND lower(json_extract(c.public_config,'$.property'))<>lower(NEW.project))
     OR (c.website_id<>NEW.website_id AND lower(json_extract(c.public_config,'$.property'))=lower(NEW.project))))
 OR EXISTS(SELECT 1 FROM site_inventory i WHERE i.website_id=NEW.website_id
    AND lower(coalesce(json_extract(i.observed,'$.observedClarity'),'')) NOT IN ('',lower(NEW.project)))
BEGIN SELECT RAISE(ABORT,'Check project and website'); END;
