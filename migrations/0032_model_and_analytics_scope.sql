-- Paid access belongs to a specific grant. Timestamp equality must never
-- promote a previously issued agent or revive a grant after disconnection.
CREATE TABLE shared_agent_grants (
  agent_id TEXT NOT NULL REFERENCES site_agents(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL,provider TEXT NOT NULL,generation TEXT NOT NULL,
  PRIMARY KEY(agent_id,provider),
  FOREIGN KEY(website_id,provider) REFERENCES shared_model_grants(website_id,provider) ON DELETE CASCADE
);
CREATE TRIGGER bind_agent_model AFTER INSERT ON site_agents
WHEN NEW.state='active' AND EXISTS(SELECT 1 FROM json_each(NEW.scopes_json) WHERE value='model:run')
BEGIN
  INSERT INTO shared_agent_grants(agent_id,website_id,provider,generation)
   SELECT NEW.id,g.website_id,g.provider,g.generation FROM shared_model_grants g
   JOIN assistant_profiles p ON p.website_id=g.website_id AND json_extract(p.config_json,'$.provider')=g.provider
   JOIN shared_models m ON m.generation=g.generation AND m.owner_id=NEW.created_by
   JOIN agency_admins a ON a.id=m.owner_id
   JOIN verified_agency_sites w ON w.id=g.website_id AND w.canonical_domain=g.domain AND w.business_id=g.business_id
   WHERE g.website_id=NEW.website_id;
END;
CREATE TRIGGER unbind_agent_model AFTER DELETE ON shared_model_grants
BEGIN
  DELETE FROM shared_agent_grants WHERE website_id=OLD.website_id AND provider=OLD.provider;
END;

-- Live and reviewed Clarity references must agree, in either order.
-- A public tag is a conflict signal only. It cannot authorize a provider.
CREATE VIEW clarity_project_evidence AS
  SELECT website_id,lower(project) project,'history' source FROM clarity_snapshots
  UNION SELECT website_id,lower(json_extract(observed,'$.observedClarity')),'tag'
    FROM site_inventory WHERE json_type(observed,'$.observedClarity')='text'
    AND trim(json_extract(observed,'$.observedClarity'))!=''
  UNION SELECT website_id,lower(json_extract(public_config,'$.property')),'live'
    FROM site_connections WHERE provider='clarity' AND state!='disconnected';
CREATE TRIGGER check_reviewed_clarity BEFORE INSERT ON clarity_snapshots
WHEN EXISTS (SELECT 1 FROM clarity_project_evidence e WHERE e.website_id!=NEW.website_id AND e.project=lower(NEW.project))
BEGIN SELECT RAISE(ABORT,'Check Clarity project'); END;
CREATE TRIGGER check_new_clarity BEFORE INSERT ON site_connections
WHEN NEW.provider='clarity' AND NEW.state!='disconnected' AND (
  json_extract(NEW.public_config,'$.property') IS NULL OR EXISTS(SELECT 1 FROM clarity_project_evidence e WHERE
    (e.website_id!=NEW.website_id AND e.project=lower(json_extract(NEW.public_config,'$.property'))) OR
    (e.website_id=NEW.website_id AND e.source!='live' AND e.project!=lower(json_extract(NEW.public_config,'$.property')))))
BEGIN SELECT RAISE(ABORT,'Check Clarity project'); END;
CREATE TRIGGER check_changed_clarity BEFORE UPDATE OF public_config,state ON site_connections
WHEN NEW.provider='clarity' AND NEW.state!='disconnected' AND (
  json_extract(NEW.public_config,'$.property') IS NULL OR EXISTS(SELECT 1 FROM clarity_project_evidence e WHERE
    (e.website_id!=NEW.website_id AND e.project=lower(json_extract(NEW.public_config,'$.property'))) OR
    (e.website_id=NEW.website_id AND e.source!='live' AND e.project!=lower(json_extract(NEW.public_config,'$.property')))))
BEGIN SELECT RAISE(ABORT,'Check Clarity project'); END;
