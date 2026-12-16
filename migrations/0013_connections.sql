CREATE TABLE site_connections (
  website_id TEXT NOT NULL REFERENCES websites(id),
  provider TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','connected','error','disconnected')),
  public_config TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(public_config)),
  last_error TEXT,
  last_sync TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (website_id,provider)
);
CREATE TABLE measurement_history (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL REFERENCES websites(id),
  provider TEXT NOT NULL,
  property TEXT NOT NULL,
  period_days INTEGER NOT NULL,
  starts TEXT NOT NULL, ends TEXT NOT NULL,
  totals TEXT NOT NULL CHECK(json_valid(totals)),
  segments TEXT NOT NULL CHECK(json_valid(segments)),
  sync_time TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(website_id,provider,property,period_days,starts,ends)
);
CREATE INDEX latest_measurements ON measurement_history (website_id,provider,period_days,sync_time);
CREATE TABLE provider_accounts (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  actor TEXT NOT NULL REFERENCES users(id),
  metadata TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(provider,actor)
);
CREATE TABLE hostinger_sites (
  domain TEXT PRIMARY KEY, wordpress INTEGER NOT NULL, annual_date TEXT,
  maintenance TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE measurement_baselines (
  id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id),
  title TEXT NOT NULL, revision_id TEXT, period_days INTEGER NOT NULL,
  before_json TEXT NOT NULL CHECK(json_valid(before_json)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, due_on TEXT NOT NULL,
  after_json TEXT, measured_at TEXT
);
CREATE TRIGGER disconnected_on_delete AFTER UPDATE OF state ON site_operations WHEN NEW.state='deleted'
BEGIN
  UPDATE site_connections SET state='disconnected',public_config='{}',last_error=NULL,last_sync=NULL,
  updated_at=CURRENT_TIMESTAMP WHERE website_id=NEW.website_id;
END;
