-- API keys are independent of the outer Cloudflare Access grant.
ALTER TABLE site_agents ADD COLUMN service_hash TEXT;
CREATE TABLE assistant_profiles (
 website_id TEXT PRIMARY KEY REFERENCES websites(id),
 config_json TEXT NOT NULL CHECK(json_valid(config_json)),
 enabled INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE agent_runs (
 id TEXT PRIMARY KEY,website_id TEXT NOT NULL REFERENCES websites(id),
 kind TEXT NOT NULL CHECK(kind IN ('audit','research','suggest','draft','assist','sync','lead-summary','media-summary')),
 trigger_type TEXT NOT NULL CHECK(trigger_type IN ('api','manual','scheduled')),
 requested_by TEXT NOT NULL, agent_id TEXT REFERENCES site_agents(id),
 schedule_id TEXT REFERENCES site_schedules(id),run_key TEXT NOT NULL UNIQUE,
 options_json TEXT NOT NULL CHECK(json_valid(options_json)),
 state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','retry','failed','completed','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0,not_before INTEGER NOT NULL DEFAULT (unixepoch()),
 lease_until INTEGER,lease_key TEXT,result_json TEXT,last_error TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 finished_at TEXT
);
CREATE INDEX jobs_due ON agent_runs(state,not_before,lease_until);
CREATE INDEX jobs_site ON agent_runs(website_id,created_at DESC);
CREATE TABLE agent_attempts (
 run_id TEXT NOT NULL REFERENCES agent_runs(id),number INTEGER NOT NULL,
 started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,ended_at TEXT,error TEXT,
 PRIMARY KEY(run_id,number)
);
CREATE TABLE model_usage (
 id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id),run_id TEXT NOT NULL REFERENCES agent_runs(id),
 provider TEXT NOT NULL,model TEXT NOT NULL,request_day TEXT NOT NULL DEFAULT (date('now')),
 input_tokens INTEGER,output_tokens INTEGER,status TEXT NOT NULL DEFAULT 'requested',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX daily_model_usage ON model_usage(website_id,provider,request_day);
CREATE TRIGGER revoke_agent AFTER UPDATE OF state ON site_agents
WHEN NEW.state!='active'
BEGIN
 UPDATE site_schedules SET enabled=0 WHERE agent_id=NEW.id;
 UPDATE agent_runs SET state='cancelled',lease_key=NULL,updated_at=CURRENT_TIMESTAMP,finished_at=CURRENT_TIMESTAMP
 WHERE agent_id=NEW.id AND state IN ('queued','running','retry');
END;
CREATE TRIGGER stop_jobs AFTER UPDATE OF state ON site_operations
WHEN NEW.state!='active'
BEGIN
 UPDATE assistant_profiles SET enabled=0 WHERE website_id=NEW.website_id;
 UPDATE agent_runs SET state='cancelled',lease_key=NULL,updated_at=CURRENT_TIMESTAMP,finished_at=CURRENT_TIMESTAMP
 WHERE website_id=NEW.website_id AND state IN ('queued','running','retry');
END;
CREATE TRIGGER disconnect_agent_on_credential_loss AFTER UPDATE OF state ON site_connections
WHEN NEW.state='disconnected'
BEGIN
 UPDATE site_schedules SET enabled=0 WHERE website_id=NEW.website_id AND
 (json_extract(options_json,'$.provider')=NEW.provider OR (NEW.provider IN ('anthropic','openai') AND kind='assist'));
END;
