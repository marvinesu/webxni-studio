-- A signed snapshot of what the independently deployed site last confirmed.
-- Keys are only in site_credentials. Neither the CMS nor the agent has a
-- generalized script execution API.
CREATE TABLE runtime_links(
 website_id TEXT PRIMARY KEY REFERENCES websites(id),
 generation TEXT NOT NULL UNIQUE,
 host TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('wordpress','worker')),
 version TEXT NOT NULL, policy TEXT NOT NULL CHECK(json_valid(policy)),
 checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, public_status INTEGER, visible INTEGER NOT NULL DEFAULT 0,
 error TEXT, applying_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE runtime_proposals(
 id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id), generation TEXT NOT NULL,
 purpose TEXT NOT NULL CHECK(purpose IN ('tracking','availability')),
 base_version TEXT NOT NULL, before_policy TEXT NOT NULL, after_policy TEXT NOT NULL,
 fingerprint TEXT NOT NULL UNIQUE, host TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 expires_at INTEGER NOT NULL, authorized_by TEXT REFERENCES users(id), authorized_at TEXT,
 state TEXT NOT NULL CHECK(state IN ('ready','applying','confirmed','uncertain','stale','discarded')),
 confirmed_at TEXT
);
CREATE INDEX runtime_history ON runtime_proposals(website_id,created_at DESC);
CREATE TRIGGER runtime_proposals_immutable BEFORE UPDATE OF id,website_id,generation,purpose,base_version,
 before_policy,after_policy,fingerprint,host,created_by,expires_at ON runtime_proposals
BEGIN
 SELECT RAISE(ABORT,'Reviewed settings are immutable');
END;
CREATE TRIGGER runtime_detach_required BEFORE UPDATE OF state ON site_operations
WHEN NEW.state='deleted' AND EXISTS(SELECT 1 FROM runtime_links WHERE website_id=NEW.website_id)
BEGIN
 SELECT RAISE(ABORT,'Disconnect the live site first');
END;
