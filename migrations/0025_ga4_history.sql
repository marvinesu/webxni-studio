-- Retain the original Search Console and Clarity table and constraints.
-- This addition has no effect on credentials, live status or measurement windows.
CREATE TABLE ga4_digests (
 id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id),
 kind TEXT NOT NULL CHECK(kind='ga4-period'), property TEXT NOT NULL,
 period TEXT NOT NULL, received TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 digest TEXT NOT NULL, imported_by TEXT NOT NULL,
 imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 mapping TEXT NOT NULL CHECK(mapping IN ('google-notice','verified-stream')),
 CHECK(json_extract(payload,'$.kind') IS kind AND json_extract(payload,'$.property') IS property
  AND json_extract(payload,'$.start') IS period AND json_extract(payload,'$.received') IS received),
 UNIQUE(website_id,property,period), UNIQUE(website_id,digest)
);
CREATE INDEX ga4_digests_site ON ga4_digests(website_id,period DESC);
CREATE VIEW website_report_history AS
 SELECT id,website_id,kind,property,period,received,payload,digest,imported_by,imported_at,NULL AS mapping FROM provider_digests
 UNION ALL
 SELECT id,website_id,kind,property,period,received,payload,digest,imported_by,imported_at,mapping FROM ga4_digests;
