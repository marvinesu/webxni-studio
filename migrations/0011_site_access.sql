-- Existing business-wide memberships remain intact. A previous version of
-- Studio cannot accidentally elevate a site grant or a read-only reviewer.
CREATE TABLE site_memberships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('editor','reviewer')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id,business_id,website_id)
);
CREATE TRIGGER site_member_tenant BEFORE INSERT ON site_memberships
WHEN NOT EXISTS (SELECT 1 FROM websites WHERE id = NEW.website_id AND business_id = NEW.business_id AND status <> 'archived')
BEGIN SELECT RAISE(ABORT,'Site not in business'); END;

CREATE VIEW studio_memberships AS
SELECT m.id,m.user_id,m.business_id,NULL AS website_id,m.role,m.created_at
FROM memberships m WHERE m.organization_id='webxni'
UNION ALL
SELECT m.id,m.user_id,m.business_id,m.website_id,m.role,m.created_at
FROM site_memberships m JOIN websites w ON w.id=m.website_id AND w.business_id=m.business_id
WHERE w.status <> 'archived';

-- Optional non-human, read-only Access service identities. No automatic
-- business membership. Revoke at either layer and the next request fails.
CREATE TABLE service_identities (
  common_name TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE media_assets ADD COLUMN website_id TEXT REFERENCES websites(id);
ALTER TABLE media_assets ADD COLUMN content_sha256 TEXT;
UPDATE media_assets SET website_id = (
  SELECT id FROM websites w WHERE w.business_id=media_assets.business_id
  AND w.id=json_extract(media_assets.metadata_json,'$.websiteId')
) WHERE json_valid(metadata_json);
UPDATE media_assets SET website_id = (
  SELECT min(id) FROM websites w WHERE w.business_id=media_assets.business_id HAVING count(*)=1
) WHERE website_id IS NULL;

CREATE UNIQUE INDEX idx_media_hash ON media_assets (business_id,website_id,content_sha256)
  WHERE status='active' AND content_sha256 IS NOT NULL;
CREATE INDEX idx_media_website ON media_assets(business_id,website_id,status);
CREATE TABLE site_permissions (
  website_id TEXT PRIMARY KEY REFERENCES websites(id) ON DELETE CASCADE,
  authorized_host TEXT NOT NULL,
  authorized_by TEXT NOT NULL REFERENCES users(id),
  authorized_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Limit discovery to the registered, owner-authorized inventory. Merely
-- registering another host never grants the agent network access.
INSERT INTO site_permissions(website_id,authorized_host,authorized_by)
SELECT id,canonical_domain,'user-webxni-admin' FROM websites
WHERE (id,canonical_domain) IN (
 ('daniels-main','danielslockkey.com'),
 ('gabis-main','gabislocksmithservices.com'),
 ('caliview-main','caliviewbuilders.com'),
 ('caliview-landscape','caliviewlandscape.com'),
 ('caliview-roofing','cvroofingwaterproofing.com')
);
CREATE TABLE request_limits (
  bucket TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  hits INTEGER NOT NULL
);
