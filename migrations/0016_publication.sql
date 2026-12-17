-- Each attempt is tied to one site and a reviewed, immutable revision. A
-- separately reviewed adapter bootstrap has no content revision.
CREATE TABLE site_releases (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL REFERENCES websites(id),
  document_id TEXT REFERENCES site_documents(id),
  revision_id TEXT REFERENCES content_revisions(id),
  content_hash TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('content','adapter','wordpress','tracking')),
  state TEXT NOT NULL CHECK(state IN ('preparing','opened','ready','approved','merging','deploying','live','invalidated','failed','abandoned')),
  path TEXT NOT NULL, domain TEXT NOT NULL,
  repository TEXT, target_branch TEXT, branch TEXT, base_sha TEXT, head_sha TEXT, tree_sha TEXT, pr_number INTEGER,
  run_id INTEGER, artifact_id INTEGER, artifact_digest TEXT, html_hash TEXT, expected_html TEXT,
  manifest_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(manifest_json)),
  checks_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(checks_json)),
  created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_by TEXT, approved_sha TEXT, approved_digest TEXT, approved_at TEXT,
  requested_by TEXT, requested_at TEXT, merge_sha TEXT, published_at TEXT,
  previous_revision TEXT, baseline_id TEXT, error TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK(kind NOT IN ('content','wordpress') OR (revision_id IS NOT NULL AND document_id IS NOT NULL)),
  CHECK(state NOT IN ('approved','merging','deploying','live') OR
    (approved_by IS NOT NULL AND approved_sha IS NOT NULL AND approved_sha=head_sha AND approved_digest IS NOT NULL AND approved_digest=artifact_digest))
);
CREATE INDEX releases_on_site ON site_releases(website_id,created_at DESC);
CREATE UNIQUE INDEX active_release ON site_releases(website_id,ifnull(document_id,kind))
 WHERE state IN ('preparing','opened','ready','approved','merging','deploying');
CREATE UNIQUE INDEX deploying_once ON site_releases(website_id) WHERE state IN ('merging','deploying');
CREATE TABLE release_views (
  id TEXT PRIMARY KEY, release_id TEXT NOT NULL REFERENCES site_releases(id),
  user_id TEXT NOT NULL REFERENCES users(id), head_sha TEXT NOT NULL, artifact_digest TEXT NOT NULL, expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(release_id,user_id)
);
CREATE TRIGGER release_content_guard BEFORE INSERT ON site_releases
 WHEN NEW.kind IN ('content','wordpress') AND NOT EXISTS (
 SELECT 1 FROM site_documents d JOIN content_revisions r ON r.id=d.head_revision
 JOIN operational_sites w ON w.id=d.website_id
 JOIN content_decisions a ON a.revision_id=r.id AND a.decision='accepted' AND a.review_hash=r.review_hash
 WHERE r.state='accepted' AND r.id=NEW.revision_id AND r.review_hash=NEW.content_hash AND d.id=NEW.document_id
 AND r.website_id=NEW.website_id AND d.website_id=NEW.website_id AND w.canonical_domain=NEW.domain AND d.path=NEW.path)
 BEGIN SELECT RAISE(ABORT,'Revision is no longer accepted'); END;
CREATE TRIGGER release_approval_guard BEFORE UPDATE OF state ON site_releases
 WHEN NEW.state IN ('approved','merging') AND (
   NOT EXISTS (SELECT 1 FROM operational_sites w JOIN site_permissions p ON w.id=p.website_id
     WHERE w.id=NEW.website_id AND w.canonical_domain=NEW.domain AND p.authorized_host=NEW.domain) OR
   (NEW.revision_id IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM site_documents d JOIN content_revisions r ON r.id=d.head_revision
      WHERE r.id=NEW.revision_id AND r.state='accepted' AND d.website_id=NEW.website_id AND d.id=NEW.document_id AND r.review_hash=NEW.content_hash))
   OR NEW.head_sha IS NULL OR NEW.artifact_digest IS NULL OR NEW.head_sha IS NOT OLD.head_sha OR NEW.artifact_digest IS NOT OLD.artifact_digest
   OR (NEW.state='approved' AND OLD.state!='ready') OR (NEW.state='merging' AND OLD.state!='approved'))
 BEGIN SELECT RAISE(ABORT,'Release changed or is disabled'); END;
CREATE TRIGGER protect_release_target BEFORE UPDATE OF website_id,document_id,revision_id,kind,domain,path,content_hash,repository,target_branch ON site_releases
 BEGIN SELECT RAISE(ABORT,'Release targets are immutable'); END;
CREATE TRIGGER stale_release AFTER UPDATE OF state ON content_revisions
 WHEN NEW.state='superseded'
 BEGIN
  UPDATE site_releases SET state='invalidated',updated_at=CURRENT_TIMESTAMP,error='A newer revision exists.'
    WHERE revision_id=NEW.id AND state IN ('preparing','opened','ready','approved');
 END;
CREATE TRIGGER pause_releases AFTER UPDATE OF state ON site_operations
 WHEN NEW.state IN ('paused','deleted')
 BEGIN
  UPDATE site_releases SET state='invalidated',updated_at=CURRENT_TIMESTAMP,error='This site was paused. Review a new release before resuming.'
    WHERE website_id=NEW.website_id AND state IN ('preparing','opened','ready','approved');
 END;
CREATE TRIGGER release_lock AFTER UPDATE OF state ON site_releases
 WHEN NEW.state='merging' AND NEW.revision_id IS NOT NULL
 BEGIN UPDATE content_revisions SET state='publishing' WHERE id=NEW.revision_id AND state='accepted'; END;
CREATE TRIGGER release_unlock AFTER UPDATE OF state ON site_releases
 WHEN NEW.state IN ('invalidated','failed','abandoned') AND OLD.state IN ('merging','deploying') AND NEW.revision_id IS NOT NULL
 BEGIN UPDATE content_revisions SET state='accepted' WHERE id=NEW.revision_id AND state='publishing'; END;
CREATE TRIGGER confirm_publication AFTER UPDATE OF state ON site_releases
 WHEN NEW.state='live' AND NEW.revision_id IS NOT NULL
 BEGIN
  UPDATE site_documents SET live_revision=NEW.revision_id,updated_at=CURRENT_TIMESTAMP
   WHERE id=NEW.document_id AND website_id=NEW.website_id AND head_revision=NEW.revision_id;
  UPDATE content_revisions SET state='published' WHERE id=NEW.revision_id AND website_id=NEW.website_id AND state='publishing';
  UPDATE blog_posts SET stage='published',published_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP
    WHERE website_id=NEW.website_id AND stage='review'
      AND id=(SELECT json_extract(origin_data,'$.blogId') FROM site_documents WHERE id=NEW.document_id)
      AND updated_at<=(SELECT created_at FROM content_revisions WHERE id=NEW.revision_id);
 END;

