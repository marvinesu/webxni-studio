-- No customer credentials or unverified domain assignments in migrations.
CREATE TABLE site_operations (
 website_id TEXT PRIMARY KEY REFERENCES websites(id) ON DELETE CASCADE,
 state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused','deleted')),
 previous_status TEXT,
 renew_on TEXT,
 dns_renew_on TEXT,
 align_dns INTEGER NOT NULL DEFAULT 0 CHECK(align_dns IN (0,1)),
 pause_on_expiry INTEGER NOT NULL DEFAULT 0 CHECK(pause_on_expiry IN (0,1)),
 paused_at TEXT,
 deleted_at TEXT,
 reason TEXT,
 updated_by TEXT,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX operations_renewal ON site_operations(state,renew_on);
CREATE TABLE site_inventory (
 website_id TEXT PRIMARY KEY REFERENCES websites(id) ON DELETE CASCADE,
 platform TEXT NOT NULL CHECK(platform IN ('repository','wordpress','unconfirmed','preview','parked')),
 aliases TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(aliases)),
 observed TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(observed)),
 checked_at TEXT,
 domain_verified_at TEXT,
 repository_verified_at TEXT,
 deployment_verified_at TEXT,
 adapter_verified_at TEXT,
 verified_sha TEXT,
 deployed_version TEXT,
 notes TEXT NOT NULL DEFAULT ''
);
CREATE TABLE site_credentials (
 scope TEXT NOT NULL, provider TEXT NOT NULL, sealed TEXT NOT NULL,
 updated_by TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(scope,provider)
);
CREATE TABLE oauth_requests (
 state_hash TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id),
 user_id TEXT NOT NULL REFERENCES users(id), provider TEXT NOT NULL,
 sealed TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE site_agents (
 id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id),
 label TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, scopes_json TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused','revoked')),
 last_seen TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX site_agents_lookup ON site_agents(website_id,state);
CREATE TABLE site_schedules (
 id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id),
 kind TEXT NOT NULL, actor_id TEXT NOT NULL, agent_id TEXT REFERENCES site_agents(id),
 options_json TEXT NOT NULL DEFAULT '{}', interval_hours INTEGER NOT NULL CHECK(interval_hours BETWEEN 1 AND 720),
 enabled INTEGER NOT NULL DEFAULT 1, next_run INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(website_id,kind)
);
CREATE VIEW operational_sites AS SELECT w.* FROM websites w
LEFT JOIN site_operations o ON o.website_id=w.id WHERE w.status<>'archived' AND COALESCE(o.state,'active')='active'
AND (COALESCE(o.pause_on_expiry,0)=0 OR o.renew_on IS NULL OR o.renew_on>date('now'));
CREATE TRIGGER prevent_automatic_publication AFTER UPDATE OF state ON site_operations
WHEN NEW.state IN ('paused','deleted') AND OLD.state!=NEW.state
BEGIN
 UPDATE site_schedules SET enabled=0 WHERE website_id=NEW.website_id;
 UPDATE site_agents SET state=CASE WHEN NEW.state='deleted' THEN 'revoked' ELSE 'paused' END
   WHERE website_id=NEW.website_id AND state!='revoked';
 DELETE FROM oauth_requests WHERE website_id=NEW.website_id;
 DELETE FROM site_credentials WHERE scope=NEW.website_id AND NEW.state='deleted';
END;
