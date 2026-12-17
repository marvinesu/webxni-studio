-- Imported summaries keep the precision of the source and remain separate
-- from OAuth, current provider status and the rolling impact windows.
CREATE TABLE provider_digests (
 id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id),
 kind TEXT NOT NULL CHECK(kind IN ('search-console-month','clarity-week')),
 property TEXT NOT NULL, period TEXT NOT NULL, received TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)), digest TEXT NOT NULL,
 imported_by TEXT NOT NULL, imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(website_id,kind,property,period), UNIQUE(website_id,digest)
);
CREATE INDEX provider_digests_site ON provider_digests(website_id,period DESC);
