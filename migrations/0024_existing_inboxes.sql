-- Source identities are registered by the operator after verifying the deployment
-- and database together. No browser or agent may supply a binding or a query.
CREATE TABLE existing_inboxes (
 website_id TEXT PRIMARY KEY REFERENCES websites(id),
 business_id TEXT NOT NULL REFERENCES businesses(id),
 domain TEXT NOT NULL,project TEXT NOT NULL,source_key TEXT NOT NULL UNIQUE,
 template TEXT NOT NULL CHECK(template IN ('contact','project','service')),
 mixed INTEGER NOT NULL DEFAULT 0 CHECK(mixed IN(0,1)),
 approved_by TEXT,approved_at TEXT,
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN(0,1)),
 last_row INTEGER NOT NULL DEFAULT 0,
 next_run INTEGER NOT NULL DEFAULT 0,
 lease TEXT,lease_until INTEGER NOT NULL DEFAULT 0,
 last_success TEXT,last_issue TEXT,checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(enabled=0 OR (approved_at IS NOT NULL AND approved_by IS NOT NULL))
);
CREATE INDEX existing_inbox_due ON existing_inboxes(enabled,next_run);
CREATE TABLE existing_submissions (
 id TEXT PRIMARY KEY,website_id TEXT NOT NULL REFERENCES websites(id),
 source_key TEXT NOT NULL,source_row INTEGER NOT NULL,
 received TEXT NOT NULL,sealed TEXT,lead_id TEXT REFERENCES leads(id),
 state TEXT NOT NULL CHECK(state IN ('review','imported','dismissed')),
 decided_by TEXT,decided_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((state='review' AND sealed IS NOT NULL AND lead_id IS NULL) OR
       (state='imported' AND sealed IS NULL AND lead_id IS NOT NULL) OR
       (state='dismissed' AND sealed IS NULL AND lead_id IS NULL)),
 UNIQUE(website_id,source_key,source_row)
);
CREATE INDEX review_submissions ON existing_submissions(website_id,state,received DESC);
CREATE TRIGGER existing_inbox_paused AFTER UPDATE OF state ON site_operations
 WHEN NEW.state IN ('paused','deleted')
 BEGIN
  UPDATE existing_inboxes SET enabled=0,lease=NULL,lease_until=0
   WHERE website_id=NEW.website_id;
 END;
CREATE TRIGGER existing_inbox_match BEFORE INSERT ON existing_submissions
 WHEN NOT EXISTS(
   SELECT 1 FROM existing_inboxes i JOIN operational_sites w ON i.website_id=w.id AND i.business_id=w.business_id
   JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
   WHERE i.website_id=NEW.website_id AND i.source_key=NEW.source_key AND i.enabled=1 AND i.domain=w.canonical_domain
    AND i.project=w.cloudflare_project AND i.lease_until>unixepoch() AND i.lease IS NOT NULL
    AND (i.mixed=0 OR NEW.state='review')
 )
 BEGIN SELECT RAISE(ABORT,'Inbox mapping changed'); END;
CREATE TRIGGER existing_lead_same_site BEFORE UPDATE OF lead_id ON existing_submissions
 WHEN NEW.lead_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM leads l WHERE l.website_id=NEW.website_id AND l.id=NEW.lead_id)
 BEGIN SELECT RAISE(ABORT,'Lead outside this inbox'); END;
