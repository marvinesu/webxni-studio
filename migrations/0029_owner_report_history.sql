-- A dated owner statement may establish a historical mapping for an
-- operator-checked Google report. It grants no access to a live stream.
-- Existing Google notices, verified stream imports and source data are intact.
CREATE TABLE owner_ga4_history (
 id TEXT PRIMARY KEY,
 website_id TEXT NOT NULL REFERENCES websites(id),
 domain TEXT NOT NULL,
 property TEXT NOT NULL,
 period TEXT NOT NULL,
 received TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 digest TEXT NOT NULL CHECK(length(digest)=64),
 imported_by TEXT NOT NULL,
 imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 confirmed_at TEXT NOT NULL,
 CHECK(json_extract(payload,'$.kind') IS 'ga4-period' AND json_extract(payload,'$.property') IS property
   AND json_extract(payload,'$.start') IS period AND json_extract(payload,'$.received') IS received),
 UNIQUE(website_id,domain,property,period), UNIQUE(website_id,domain,digest)
);
CREATE TRIGGER confirm_google_history BEFORE INSERT ON owner_ga4_history
WHEN NOT EXISTS (
  SELECT 1 FROM operational_sites w JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
  WHERE w.id=NEW.website_id AND w.canonical_domain=NEW.domain
) OR EXISTS (
  SELECT 1 FROM ga4_digests d WHERE d.property=NEW.property AND (d.website_id!=NEW.website_id OR d.period=NEW.period)
) OR EXISTS (
  SELECT 1 FROM owner_ga4_history h WHERE h.property=NEW.property AND (h.website_id!=NEW.website_id OR h.domain!=NEW.domain)
)
BEGIN SELECT RAISE(ABORT,'Recheck property, period and website'); END;

CREATE VIEW studio_report_history AS
 SELECT * FROM website_report_history
 UNION ALL
 SELECT h.id,h.website_id,'ga4-period',h.property,h.period,h.received,h.payload,h.digest,h.imported_by,h.imported_at,'owner-confirmed'
 FROM owner_ga4_history h JOIN websites w ON w.id=h.website_id AND w.canonical_domain=h.domain;
