PRAGMA foreign_keys = ON;

CREATE TABLE github_fixture_previews (
  revision_id TEXT PRIMARY KEY REFERENCES revisions(id) ON DELETE CASCADE,
  repository_full_name TEXT NOT NULL,
  target_branch TEXT NOT NULL,
  revision_digest TEXT NOT NULL,
  fixture_commit_sha TEXT NOT NULL,
  diff_json TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE github_fixture_approvals (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL UNIQUE REFERENCES revisions(id) ON DELETE CASCADE,
  revision_digest TEXT NOT NULL,
  approved_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE github_fixture_releases (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  revision_id TEXT REFERENCES revisions(id) ON DELETE SET NULL,
  repository_full_name TEXT NOT NULL,
  fixture_commit_sha TEXT NOT NULL,
  previous_release_id TEXT REFERENCES github_fixture_releases(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'superseded', 'rolled_back')),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  rolled_back_at TEXT
);

CREATE TABLE github_fixture_attempts (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  revision_id TEXT REFERENCES revisions(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN ('publish', 'rollback')),
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed')),
  from_release_id TEXT REFERENCES github_fixture_releases(id) ON DELETE SET NULL,
  to_release_id TEXT REFERENCES github_fixture_releases(id) ON DELETE SET NULL,
  actor_id TEXT NOT NULL REFERENCES users(id),
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX idx_github_fixture_active_release
  ON github_fixture_releases(website_id) WHERE status = 'active';
CREATE INDEX idx_github_fixture_releases_website
  ON github_fixture_releases(website_id, created_at DESC);
CREATE INDEX idx_github_fixture_attempts_website
  ON github_fixture_attempts(website_id, created_at DESC);
