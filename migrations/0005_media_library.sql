ALTER TABLE media_assets
ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived'));

ALTER TABLE media_assets
ADD COLUMN archived_at TEXT;

CREATE TABLE media_usages (
  id TEXT PRIMARY KEY,
  media_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  usage_type TEXT NOT NULL CHECK (usage_type IN ('page', 'blog', 'brand', 'other')),
  usage_reference TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (media_asset_id, website_id, usage_reference)
);

CREATE INDEX idx_media_business_status ON media_assets(business_id, status, created_at DESC);
CREATE INDEX idx_media_usage_asset ON media_usages(media_asset_id);
