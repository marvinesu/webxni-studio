-- The agency can share a model, never a website's other credentials or data.
-- Each generation has a separate AES-GCM scope. Revocation is independent by site.
CREATE VIEW verified_agency_sites AS
 SELECT w.id,w.business_id,w.canonical_domain,i.platform
 FROM operational_sites w JOIN businesses b ON b.id=w.business_id AND b.organization_id='webxni' AND b.status!='archived'
 JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
 JOIN site_inventory i ON i.website_id=w.id AND i.domain_verified_at IS NOT NULL AND i.platform IN ('repository','wordpress');
CREATE VIEW agency_admins AS
 SELECT DISTINCT u.id,u.email FROM users u JOIN memberships m ON m.user_id=u.id AND m.organization_id='webxni'
 AND m.business_id IS NULL AND m.role='webxni_admin' WHERE u.status='active'
 AND NOT EXISTS(SELECT 1 FROM service_identities s WHERE s.user_id=u.id);

CREATE TABLE agency_preferences (
 owner_id TEXT PRIMARY KEY REFERENCES users(id),
 clarity_email TEXT NOT NULL CHECK(length(clarity_email)<=254),
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE shared_models (
 provider TEXT PRIMARY KEY CHECK(provider IN ('anthropic','openai')),
 generation TEXT NOT NULL UNIQUE,
 owner_id TEXT NOT NULL REFERENCES users(id), model TEXT NOT NULL,
 daily_limit INTEGER CHECK(daily_limit IS NULL OR daily_limit BETWEEN 1 AND 100000),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE shared_model_grants (
 website_id TEXT NOT NULL REFERENCES websites(id),business_id TEXT NOT NULL REFERENCES businesses(id),
 domain TEXT NOT NULL,provider TEXT NOT NULL REFERENCES shared_models(provider) ON DELETE CASCADE,
 generation TEXT NOT NULL,granted_by TEXT NOT NULL REFERENCES users(id),created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY (website_id,provider)
);
ALTER TABLE model_usage ADD COLUMN generation TEXT;
CREATE INDEX shared_daily_usage ON model_usage(generation,request_day);
CREATE INDEX model_run_charges ON model_usage(run_id);
-- Operator requests have no public endpoint. A scheduled worker consumes one
-- once and rechecks the active administrator, exact source and each destination.
CREATE TABLE shared_model_requests (
 id TEXT PRIMARY KEY, actor TEXT NOT NULL REFERENCES users(id),
 source_id TEXT NOT NULL REFERENCES websites(id), source_revision TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('anthropic','openai')), model TEXT NOT NULL,
 targets TEXT NOT NULL CHECK(json_valid(targets) AND json_type(targets)='array'),
 daily_limit INTEGER CHECK(daily_limit IS NULL OR daily_limit BETWEEN 1 AND 100000),
 authorization TEXT NOT NULL CHECK(length(authorization) BETWEEN 20 AND 500),
 submitted_by TEXT NOT NULL,expires INTEGER NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','processing','completed','failed','expired')),
 reason TEXT,finished_at TEXT
);

CREATE TRIGGER shared_model_validate BEFORE INSERT ON shared_model_grants
WHEN NOT EXISTS (
 SELECT 1 FROM verified_agency_sites w JOIN shared_models m ON m.provider=NEW.provider AND m.generation=NEW.generation
 JOIN agency_admins a ON a.id=m.owner_id AND a.id=NEW.granted_by
 JOIN site_credentials k ON k.scope='@model:'||m.generation AND k.provider=m.provider AND k.updated_by=m.owner_id
 WHERE w.id=NEW.website_id AND w.business_id=NEW.business_id AND w.canonical_domain=NEW.domain)
 OR EXISTS (SELECT 1 FROM site_connections c WHERE c.website_id=NEW.website_id AND c.provider=NEW.provider AND c.state!='disconnected')
 OR EXISTS (SELECT 1 FROM site_credentials k WHERE k.scope=NEW.website_id AND k.provider=NEW.provider)
 OR EXISTS (SELECT 1 FROM site_schedules s WHERE s.website_id=NEW.website_id AND s.kind='assist' AND s.enabled=1)
 OR EXISTS (SELECT 1 FROM agent_runs r WHERE r.website_id=NEW.website_id AND r.kind='assist' AND r.state IN ('queued','retry','running'))
BEGIN SELECT RAISE(ABORT,'Model access changed'); END;

CREATE TRIGGER shared_model_connect AFTER INSERT ON shared_model_grants
BEGIN
 INSERT INTO site_connections(website_id,provider,state,public_config)
 SELECT NEW.website_id,m.provider,'connected',json_object('model',m.model,'dailyRuns',m.daily_limit,
   'shared',json('true'),'generation',m.generation) FROM shared_models m WHERE m.generation=NEW.generation
 ON CONFLICT(website_id,provider) DO UPDATE SET public_config=excluded.public_config,state='connected',
 last_sync=NULL,last_error=NULL,updated_at=CURRENT_TIMESTAMP;
END;

CREATE TRIGGER shared_model_separate AFTER UPDATE OF state,public_config ON site_connections
WHEN json_extract(OLD.public_config,'$.shared')=1 AND
 (NEW.state!='connected' OR json_extract(NEW.public_config,'$.shared') IS NOT 1
  OR json_extract(NEW.public_config,'$.generation') IS NOT json_extract(OLD.public_config,'$.generation'))
BEGIN
 DELETE FROM shared_model_grants WHERE website_id=OLD.website_id AND provider=OLD.provider
  AND generation=json_extract(OLD.public_config,'$.generation');
END;
CREATE TRIGGER shared_model_detach AFTER DELETE ON shared_model_grants
BEGIN
 UPDATE site_connections SET state='disconnected',public_config='{}',last_sync=NULL,last_error=NULL,updated_at=CURRENT_TIMESTAMP
 WHERE website_id=OLD.website_id AND provider=OLD.provider AND json_extract(public_config,'$.generation')=OLD.generation;
 UPDATE site_schedules SET enabled=0 WHERE website_id=OLD.website_id AND kind='assist';
 UPDATE agent_runs SET state='cancelled',lease_key=NULL,updated_at=CURRENT_TIMESTAMP,finished_at=CURRENT_TIMESTAMP
 WHERE website_id=OLD.website_id AND kind='assist' AND state IN ('queued','retry','running');
END;
CREATE TRIGGER shared_model_forget AFTER DELETE ON shared_models
BEGIN
 DELETE FROM shared_model_grants WHERE provider=OLD.provider AND generation=OLD.generation;
 DELETE FROM site_credentials WHERE scope='@model:'||OLD.generation AND provider=OLD.provider;
END;
CREATE TRIGGER shared_model_unverify AFTER DELETE ON site_permissions
BEGIN DELETE FROM shared_model_grants WHERE website_id=OLD.website_id; END;
CREATE TRIGGER shared_model_move AFTER UPDATE OF business_id,canonical_domain ON websites
WHEN OLD.business_id!=NEW.business_id OR OLD.canonical_domain!=NEW.canonical_domain
BEGIN DELETE FROM shared_model_grants WHERE website_id=OLD.id; END;
CREATE TRIGGER shared_model_host AFTER UPDATE OF authorized_host ON site_permissions
WHEN OLD.authorized_host!=NEW.authorized_host
BEGIN DELETE FROM shared_model_grants WHERE website_id=OLD.website_id; END;
CREATE TRIGGER shared_model_invalidate AFTER UPDATE OF domain_verified_at,platform ON site_inventory
WHEN NEW.domain_verified_at IS NULL OR NEW.platform NOT IN ('repository','wordpress')
BEGIN DELETE FROM shared_model_grants WHERE website_id=OLD.website_id; END;
