-- A check permits drafting against a matching website. This table is
-- deliberately independent of the repository publication grants.
CREATE TABLE layout_checks (
 website_id TEXT PRIMARY KEY REFERENCES websites(id),
 domain TEXT NOT NULL,repository TEXT NOT NULL,branch TEXT NOT NULL,project TEXT,
 renderer TEXT NOT NULL,source_hash TEXT NOT NULL,
 fields_json TEXT NOT NULL CHECK(json_valid(fields_json)),
 checked_by TEXT NOT NULL,checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Keep the original rendering family on disk for D1 backwards compatibility.
-- For a public HTML snapshot, make the specific engine explicit.
ALTER TABLE site_documents ADD COLUMN layout TEXT CHECK(layout IN ('static'));
CREATE TRIGGER static_layout_guard BEFORE INSERT ON site_documents
 WHEN NEW.layout='static' AND (NEW.adapter!='astro' OR NOT EXISTS (
   SELECT 1 FROM layout_checks v JOIN operational_sites w ON w.id=v.website_id
    JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
    JOIN site_inventory i ON i.website_id=w.id AND i.platform='repository'
   WHERE w.id=NEW.website_id AND v.domain=w.canonical_domain AND v.repository=w.repository_full_name
   AND v.branch=w.production_branch AND v.project IS w.cloudflare_project
   AND v.renderer=json_extract(NEW.origin_data,'$.renderer')
 ))
 BEGIN SELECT RAISE(ABORT,'Static layout not verified'); END;
CREATE TRIGGER prevent_static_publication BEFORE INSERT ON site_releases
 WHEN NEW.document_id IS NOT NULL AND EXISTS(SELECT 1 FROM site_documents WHERE id=NEW.document_id AND layout='static')
 BEGIN SELECT RAISE(ABORT,'This project has no verified release adapter'); END;
