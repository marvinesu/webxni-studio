CREATE TABLE optimization_runs (
  id TEXT PRIMARY KEY,
  run_type TEXT NOT NULL CHECK (run_type IN ('scheduled', 'manual')),
  business_id TEXT REFERENCES businesses(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  websites_checked INTEGER NOT NULL DEFAULT 0,
  findings_created INTEGER NOT NULL DEFAULT 0,
  details_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT
);

CREATE TABLE seo_audits (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES optimization_runs(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('completed', 'failed')),
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  summary_json TEXT NOT NULL DEFAULT '{}',
  checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE seo_recommendations (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  audit_id TEXT NOT NULL REFERENCES seo_audits(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('technical', 'content', 'structured_data', 'ai_visibility')),
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'warning', 'opportunity')),
  title TEXT NOT NULL,
  recommendation TEXT NOT NULL,
  evidence TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (website_id, code)
);

CREATE INDEX idx_optimizer_runs_business ON optimization_runs(business_id, started_at DESC);
CREATE INDEX idx_seo_audits_website_date ON seo_audits(website_id, checked_at DESC);
CREATE INDEX idx_seo_recommendations_website_status ON seo_recommendations(website_id, status, severity);
