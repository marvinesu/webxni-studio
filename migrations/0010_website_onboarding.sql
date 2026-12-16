CREATE TABLE website_onboarding_drafts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  canonical_domain TEXT NOT NULL,
  repository_full_name TEXT,
  production_branch TEXT NOT NULL DEFAULT 'main',
  adapter TEXT NOT NULL CHECK (adapter IN ('astro-structured', 'static-html', 'node-astro', 'custom')),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'approved', 'registered', 'rejected')),
  created_by TEXT NOT NULL REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT,
  website_id TEXT REFERENCES websites(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (business_id, canonical_domain)
);

CREATE INDEX idx_onboarding_business_state
ON website_onboarding_drafts(business_id, state, created_at DESC);
