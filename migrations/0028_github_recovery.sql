-- A recovery is a copy of a pinned, publicly served static tree. It does
-- not enable hosting, restore credentials or create a publication grant.
ALTER TABLE site_operations ADD COLUMN deletion_cycle INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER next_deletion_cycle AFTER UPDATE OF state ON site_operations
WHEN NEW.state='deleted' AND OLD.state!='deleted'
BEGIN
  UPDATE site_operations SET deletion_cycle=deletion_cycle+1 WHERE website_id=NEW.website_id;
END;

CREATE TABLE github_snapshots (
  website_id TEXT NOT NULL REFERENCES websites(id),
  business_id TEXT NOT NULL REFERENCES businesses(id),
  domain TEXT NOT NULL,
  repository TEXT NOT NULL,
  branch TEXT NOT NULL,
  commit_sha TEXT NOT NULL CHECK(length(commit_sha)=40),
  tree_sha TEXT NOT NULL CHECK(length(tree_sha)=40),
  manifest TEXT NOT NULL CHECK(json_valid(manifest) AND json_type(manifest)='array'
    AND json_array_length(manifest) BETWEEN 1 AND 36),
  zip_hash TEXT NOT NULL CHECK(length(zip_hash)=64),
  bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 4500000),
  source TEXT NOT NULL CHECK(source IN ('operator','worker')),
  prepared_by TEXT NOT NULL,
  prepared_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(website_id,domain,repository,branch,commit_sha),
  UNIQUE(website_id,zip_hash,commit_sha)
);
CREATE TABLE github_restores (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL,
  zip_hash TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  deletion_cycle INTEGER NOT NULL,
  restored_by TEXT NOT NULL REFERENCES users(id),
  restored_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(website_id,deletion_cycle),
  FOREIGN KEY(website_id,zip_hash,commit_sha) REFERENCES github_snapshots(website_id,zip_hash,commit_sha)
);
-- The original business may have changed, the actor may have lost access,
-- or the record may have been restored and deleted again during review.
CREATE TRIGGER github_restore_guard BEFORE INSERT ON github_restores
WHEN NOT EXISTS (
  SELECT 1 FROM github_snapshots s
  JOIN websites w ON w.id=s.website_id AND w.business_id=s.business_id AND w.repository_full_name=s.repository
    AND w.production_branch=s.branch AND w.canonical_domain=s.domain AND w.status='archived' AND w.adapter='static-html'
  JOIN businesses b ON b.id=w.business_id AND b.organization_id='webxni' AND b.status!='archived'
  JOIN site_inventory i ON i.website_id=w.id AND i.verified_sha=s.commit_sha AND i.repository_verified_at IS NOT NULL AND i.platform='repository'
  JOIN site_operations o ON o.website_id=w.id AND o.state='deleted' AND o.deletion_cycle=NEW.deletion_cycle
  JOIN users u ON u.id=NEW.restored_by AND u.status='active'
  JOIN studio_memberships m ON m.user_id=u.id AND m.website_id IS NULL
    AND ((m.business_id IS NULL AND m.role='webxni_admin') OR (m.business_id=w.business_id AND m.role='business_owner'))
  WHERE s.website_id=NEW.website_id AND s.zip_hash=NEW.zip_hash AND s.commit_sha=NEW.commit_sha
    AND NOT EXISTS(SELECT 1 FROM runtime_links r WHERE r.website_id=w.id)
) BEGIN SELECT RAISE(ABORT,'Stale recovery'); END;

CREATE TRIGGER github_restore_paused AFTER INSERT ON github_restores
BEGIN
  UPDATE site_operations SET state='paused',deleted_at=NULL,paused_at=CURRENT_TIMESTAMP,
    reason='Restored from GitHub into Studio. Verify the domain and hosting before any public release.',
    updated_by=NEW.restored_by,updated_at=CURRENT_TIMESTAMP WHERE website_id=NEW.website_id;
  UPDATE websites SET status=COALESCE((SELECT previous_status FROM site_operations WHERE website_id=NEW.website_id),'setup')
    WHERE id=NEW.website_id;
  DELETE FROM site_permissions WHERE website_id=NEW.website_id;
  UPDATE site_inventory SET domain_verified_at=NULL,deployment_verified_at=NULL WHERE website_id=NEW.website_id;
END;
