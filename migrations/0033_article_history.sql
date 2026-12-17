-- Preserve the content of every editable Blog version before it becomes a
-- page. Version numbers are local to the post, including same-second saves.
ALTER TABLE blog_posts ADD COLUMN draft_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE blog_posts ADD COLUMN draft_editor TEXT REFERENCES users(id);
ALTER TABLE blog_posts ADD COLUMN restored_version INTEGER;
ALTER TABLE content_revisions ADD COLUMN article_version INTEGER;

CREATE TABLE blog_versions (
  post_id TEXT NOT NULL REFERENCES blog_posts(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id),
  version INTEGER NOT NULL CHECK(version>0),
  editor_id TEXT REFERENCES users(id),
  origin TEXT NOT NULL CHECK(origin IN ('baseline','user','agent','restored')),
  restored_from INTEGER,
  title TEXT NOT NULL, slug TEXT NOT NULL, stage TEXT NOT NULL,
  brief_json TEXT NOT NULL, research_json TEXT NOT NULL, content_json TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  PRIMARY KEY(post_id,version)
);
CREATE TRIGGER immutable_blog_version BEFORE UPDATE ON blog_versions
BEGIN SELECT RAISE(ABORT,'Saved article versions are immutable'); END;

-- Older drafts have no reliable last editor. Do not infer one from authorship.
-- A completed assistant run and its matching audit event can identify the origin.
INSERT INTO blog_versions(post_id,website_id,version,origin,title,slug,stage,brief_json,research_json,content_json,saved_at)
SELECT p.id,p.website_id,1,
 CASE WHEN EXISTS(SELECT 1 FROM agent_runs a JOIN audit_events e ON e.target_id=p.id AND e.action='article.draft'
    AND json_extract(e.details_json,'$.job')=a.id AND e.actor_type='agent'
    WHERE a.website_id=p.website_id AND a.id=CASE WHEN json_valid(p.brief_json) THEN json_extract(p.brief_json,'$.run') END
      AND a.state='completed' AND json_extract(a.result_json,'$.articleId')=p.id)
    AND NOT EXISTS(SELECT 1 FROM audit_events u WHERE u.action='blog.post.update' AND u.target_id=p.id)
 THEN 'agent' ELSE 'baseline' END,
 p.title,p.slug,p.stage,p.brief_json,p.research_json,p.content_json,p.updated_at
FROM blog_posts p WHERE stage IN ('idea','research','draft','review');

CREATE TRIGGER capture_initial_article AFTER INSERT ON blog_posts
WHEN NEW.stage IN ('idea','research','draft','review')
BEGIN
  INSERT INTO blog_versions(post_id,website_id,version,editor_id,origin,title,slug,stage,brief_json,research_json,content_json,saved_at)
  SELECT NEW.id,NEW.website_id,1,NEW.author_id,
    CASE WHEN EXISTS(SELECT 1 FROM agent_runs a WHERE a.website_id=NEW.website_id AND a.state='running'
      AND a.kind='assist' AND a.id=json_extract(NEW.brief_json,'$.run')) THEN 'agent' ELSE 'user' END,
    NEW.title,NEW.slug,NEW.stage,NEW.brief_json,NEW.research_json,NEW.content_json,NEW.updated_at;
END;

-- The client supplies the version it saw. Compare it inside the same
-- transaction as the edit and audit event, including during a restore.
CREATE TRIGGER check_blog_version BEFORE UPDATE OF draft_version ON blog_posts
WHEN NEW.draft_version<>OLD.draft_version+1 OR OLD.stage NOT IN ('idea','research','draft','review')
 OR NEW.website_id<>OLD.website_id
 OR (NEW.restored_version IS NOT NULL AND (NEW.stage!='draft' OR NOT EXISTS (
   SELECT 1 FROM blog_versions v WHERE v.post_id=OLD.id AND v.website_id=OLD.website_id
     AND v.version=NEW.restored_version AND v.version<OLD.draft_version
     AND v.title=NEW.title AND v.slug=NEW.slug AND v.brief_json=NEW.brief_json
     AND v.research_json=NEW.research_json AND v.content_json=NEW.content_json)))
BEGIN SELECT RAISE(ABORT,'Stale article version'); END;

CREATE TRIGGER lock_article_publication BEFORE UPDATE OF title,slug,stage,brief_json,research_json,content_json ON blog_posts
WHEN NEW.stage IN ('idea','research','draft','review') AND EXISTS(
 SELECT 1 FROM site_documents d JOIN site_releases r ON r.document_id=d.id AND r.website_id=d.website_id
 WHERE d.website_id=OLD.website_id AND json_extract(d.origin_data,'$.blogId')=OLD.id AND r.state IN ('merging','deploying'))
BEGIN SELECT RAISE(ABORT,'Article publication in progress'); END;

CREATE TRIGGER save_article_version AFTER UPDATE OF title,slug,stage,brief_json,research_json,content_json ON blog_posts
WHEN NEW.stage IN ('idea','research','draft','review')
BEGIN
  -- A Worker being replaced can still complete an earlier unversioned edit.
  -- Preserve that edit without attributing it to the previous writer.
  UPDATE blog_posts SET draft_version=OLD.draft_version+1,draft_editor=NULL,restored_version=NULL
    WHERE id=NEW.id AND draft_version=OLD.draft_version;
  INSERT INTO blog_versions(post_id,website_id,version,editor_id,origin,restored_from,title,slug,stage,brief_json,research_json,content_json,saved_at)
  SELECT id,website_id,draft_version,draft_editor,
    CASE WHEN draft_editor IS NULL THEN 'baseline' WHEN restored_version IS NOT NULL THEN 'restored' ELSE 'user' END,
    restored_version,title,slug,stage,brief_json,research_json,content_json,updated_at FROM blog_posts WHERE id=NEW.id;
  UPDATE content_revisions SET state='superseded'
    WHERE website_id=NEW.website_id AND state IN ('draft','review','accepted') AND id IN (
      SELECT d.head_revision FROM site_documents d WHERE d.website_id=NEW.website_id AND json_extract(d.origin_data,'$.blogId')=NEW.id);
END;

-- Supplemental edits to a prepared page inherit its article version. An
-- article change always requires preparing a fresh page before approval.
CREATE TRIGGER pin_article_version BEFORE INSERT ON content_revisions
WHEN EXISTS (SELECT 1 FROM site_documents d WHERE d.id=NEW.document_id AND json_extract(d.origin_data,'$.blogId') IS NOT NULL)
 AND NOT EXISTS (
   SELECT 1 FROM site_documents d JOIN blog_posts b ON b.website_id=d.website_id AND b.id=json_extract(d.origin_data,'$.blogId')
   WHERE d.id=NEW.document_id AND d.website_id=NEW.website_id AND b.draft_version=NEW.article_version
     AND b.stage IN ('review','published'))
BEGIN SELECT RAISE(ABORT,'Article preparation is stale'); END;
CREATE TRIGGER immutable_article_input BEFORE UPDATE OF article_version ON content_revisions
BEGIN SELECT RAISE(ABORT,'Article inputs are immutable'); END;

CREATE TRIGGER release_article_guard BEFORE INSERT ON site_releases
WHEN NEW.revision_id IS NOT NULL
 AND EXISTS (SELECT 1 FROM site_documents d WHERE d.id=NEW.document_id AND json_extract(d.origin_data,'$.blogId') IS NOT NULL)
 AND NOT EXISTS (
   SELECT 1 FROM site_documents d JOIN blog_posts b ON b.website_id=d.website_id AND b.id=json_extract(d.origin_data,'$.blogId')
    JOIN content_revisions r ON r.document_id=d.id AND r.website_id=d.website_id AND r.id=NEW.revision_id
   WHERE d.id=NEW.document_id AND d.website_id=NEW.website_id AND b.draft_version=r.article_version
     AND b.stage IN ('review','published'))
BEGIN SELECT RAISE(ABORT,'Article preparation is stale'); END;
