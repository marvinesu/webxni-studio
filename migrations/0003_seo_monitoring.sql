CREATE TABLE seo_keywords (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  keyword TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'United States',
  target_url TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (website_id, keyword, location)
);

CREATE TABLE seo_keyword_snapshots (
  id TEXT PRIMARY KEY,
  keyword_id TEXT NOT NULL REFERENCES seo_keywords(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('search_console', 'serp_provider', 'manual')),
  position REAL,
  previous_position REAL,
  search_volume INTEGER,
  impressions INTEGER,
  clicks INTEGER,
  ctr REAL,
  checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  details_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX idx_seo_keywords_website ON seo_keywords(website_id, active, created_at DESC);
CREATE INDEX idx_seo_snapshots_keyword_date ON seo_keyword_snapshots(keyword_id, checked_at DESC);
