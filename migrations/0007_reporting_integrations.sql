CREATE TABLE reporting_connections (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('search_console', 'ga4')),
  status TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected', 'revoked', 'error')),
  last_synced_at TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (business_id, provider)
);

CREATE TABLE reporting_properties (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES reporting_connections(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  external_property_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (connection_id, website_id),
  UNIQUE (connection_id, external_property_key)
);

CREATE TABLE reporting_snapshots (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES reporting_properties(id) ON DELETE CASCADE,
  period TEXT NOT NULL CHECK (period IN ('7d', '28d', '90d')),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  metrics_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (property_id, period, period_end)
);

CREATE INDEX idx_reporting_connections_business ON reporting_connections(business_id, provider);
CREATE INDEX idx_reporting_properties_website ON reporting_properties(website_id, active);
CREATE INDEX idx_reporting_snapshots_property_period ON reporting_snapshots(property_id, period, period_end DESC);
