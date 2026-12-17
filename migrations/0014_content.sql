CREATE TABLE site_documents (
 id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id),
 path TEXT NOT NULL, adapter TEXT NOT NULL CHECK(adapter IN ('astro','wordpress')),
 source_url TEXT NOT NULL, template TEXT NOT NULL, template_hash TEXT NOT NULL,
 origin_data TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(origin_data)),
 source_hash TEXT NOT NULL, original TEXT NOT NULL CHECK(json_valid(original)),
 title TEXT NOT NULL, live_revision TEXT, head_revision TEXT,
 created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(website_id,path)
);
CREATE TABLE content_revisions (
 id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES websites(id),
 document_id TEXT NOT NULL REFERENCES site_documents(id),
 parent_id TEXT REFERENCES content_revisions(id), restored_from TEXT,
 author_id TEXT NOT NULL, author_type TEXT NOT NULL CHECK(author_type IN ('agent','user')),
 requested_by TEXT NOT NULL, review_hash TEXT NOT NULL, summary TEXT NOT NULL,
 page_json TEXT NOT NULL CHECK(json_valid(page_json)), evidence_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(evidence_json)),
 state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','review','changes','declined','accepted','superseded','publishing','published')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX site_revisions ON content_revisions(website_id,document_id,created_at DESC);
CREATE TRIGGER current_revision BEFORE INSERT ON content_revisions
WHEN NOT EXISTS(SELECT 1 FROM site_documents d JOIN operational_sites w ON d.website_id=w.id
 WHERE d.id=NEW.document_id AND d.website_id=NEW.website_id AND d.head_revision IS NEW.parent_id
 AND NOT EXISTS(SELECT 1 FROM content_revisions r WHERE r.id=d.head_revision AND r.state='publishing'))
BEGIN SELECT RAISE(ABORT,'Stale content head'); END;
CREATE TRIGGER advance_revision AFTER INSERT ON content_revisions
BEGIN
 UPDATE content_revisions SET state='superseded' WHERE id=NEW.parent_id AND state IN ('draft','review','accepted');
 UPDATE site_documents SET head_revision=NEW.id,title=json_extract(NEW.page_json,'$.title'),updated_at=CURRENT_TIMESTAMP WHERE id=NEW.document_id;
END;
CREATE TRIGGER immutable_revision BEFORE UPDATE OF page_json,review_hash,author_id,author_type,requested_by,parent_id,evidence_json,website_id,document_id ON content_revisions
BEGIN SELECT RAISE(ABORT,'Revisions are immutable'); END;
CREATE TABLE content_decisions (
 id TEXT PRIMARY KEY,revision_id TEXT NOT NULL REFERENCES content_revisions(id),user_id TEXT NOT NULL REFERENCES users(id),
 decision TEXT NOT NULL CHECK(decision IN ('review','changes','declined','accepted')),
 review_hash TEXT NOT NULL,feedback TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER review_current BEFORE INSERT ON content_decisions
WHEN NOT EXISTS(SELECT 1 FROM content_revisions r JOIN site_documents d ON d.head_revision=r.id JOIN operational_sites w ON d.website_id=w.id
 WHERE r.id=NEW.revision_id AND r.review_hash=NEW.review_hash AND
 ((r.state='draft' AND NEW.decision='review') OR (r.state='review' AND NEW.decision IN ('changes','declined','accepted'))))
BEGIN SELECT RAISE(ABORT,'Review state changed'); END;
CREATE TRIGGER apply_decision AFTER INSERT ON content_decisions
BEGIN
 UPDATE content_revisions SET state=NEW.decision WHERE id=NEW.revision_id;
END;
CREATE TABLE reusable_blocks (
 id TEXT PRIMARY KEY,website_id TEXT NOT NULL REFERENCES websites(id),label TEXT NOT NULL,
 block_json TEXT NOT NULL CHECK(json_valid(block_json)),created_by TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(website_id,label)
);
CREATE TABLE discovery_reports (
 id TEXT PRIMARY KEY,website_id TEXT NOT NULL REFERENCES websites(id),requested_by TEXT NOT NULL,
 report TEXT NOT NULL CHECK(json_valid(report)),created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX website_discovery ON discovery_reports(website_id,created_at DESC);
CREATE TABLE wordpress_exports (
 revision_id TEXT PRIMARY KEY REFERENCES content_revisions(id), post_id INTEGER NOT NULL,post_type TEXT NOT NULL,
 content_hash TEXT NOT NULL, preview_url TEXT NOT NULL, source_backup TEXT,approved_by TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,published_at TEXT, published_by TEXT
);
