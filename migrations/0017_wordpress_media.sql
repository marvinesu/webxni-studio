-- Media sent to WordPress are public even if their host post is still a draft.
-- Keep the host, source digest and remote ID so future revisions can reuse them.
CREATE TABLE wordpress_media (
  website_id TEXT NOT NULL REFERENCES websites(id),
  domain TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  attachment_id INTEGER NOT NULL,
  source_url TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(website_id,domain,content_sha256)
);
