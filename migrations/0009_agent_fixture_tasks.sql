PRAGMA foreign_keys = ON;

CREATE TABLE agent_fixture_tasks (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES users(id),
  requested_tool TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('proposed', 'approved', 'denied', 'revoked')),
  request_text TEXT NOT NULL,
  source_content TEXT NOT NULL DEFAULT '',
  page_path TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  proposal_json TEXT,
  proposal_digest TEXT,
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_agent_fixture_tasks_business_website
  ON agent_fixture_tasks(business_id, website_id, created_at DESC);
CREATE INDEX idx_agent_fixture_tasks_status
  ON agent_fixture_tasks(business_id, status, updated_at DESC);
