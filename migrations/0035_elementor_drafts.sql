-- Immutable proposals, separate from ordinary WordPress documents and
-- release approval. This workflow can only create a new unpublished draft.
CREATE TABLE elementor_reviews (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  website_id TEXT NOT NULL REFERENCES websites(id),
  domain TEXT NOT NULL,
  editor_account INTEGER NOT NULL CHECK(editor_account>0),
  page_id INTEGER NOT NULL CHECK(page_id>0),
  digest TEXT NOT NULL CHECK(length(digest)=64),
  plan_json TEXT NOT NULL CHECK(json_valid(plan_json)),
  state TEXT NOT NULL DEFAULT 'review' CHECK(state IN ('review','dismissed','creating','unconfirmed','draft','changed')),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_by TEXT REFERENCES users(id),
  decided_at TEXT,
  draft_id INTEGER,
  draft_digest TEXT,
  preview TEXT,
  checked_at TEXT,
  CHECK((state='review' AND decided_by IS NULL AND decided_at IS NULL) OR (state<>'review' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CHECK((state IN ('draft','changed') AND draft_id IS NOT NULL) OR (state NOT IN ('draft','changed') AND draft_id IS NULL AND draft_digest IS NULL AND preview IS NULL)),
  CHECK(state NOT IN ('draft','changed') OR (draft_id IS NOT NULL AND draft_id>0 AND draft_id<>page_id AND draft_digest IS NOT NULL AND length(draft_digest)=64 AND preview IS NOT NULL))
);
CREATE INDEX elementor_history ON elementor_reviews(website_id,business_id,domain,created_at DESC);
CREATE TRIGGER immutable_elementor_proposal BEFORE UPDATE OF
  id,business_id,website_id,domain,editor_account,page_id,digest,plan_json,created_by,created_at ON elementor_reviews
BEGIN SELECT RAISE(ABORT,'A saved Elementor proposal cannot be edited'); END;
CREATE TRIGGER immutable_elementor_draft BEFORE UPDATE OF draft_id,draft_digest,preview ON elementor_reviews
WHEN OLD.draft_id IS NOT NULL AND (OLD.draft_id IS NOT NEW.draft_id OR OLD.draft_digest IS NOT NEW.draft_digest OR OLD.preview IS NOT NEW.preview)
BEGIN SELECT RAISE(ABORT,'A reviewed native draft cannot be replaced'); END;
CREATE TRIGGER immutable_elementor_decision BEFORE UPDATE OF decided_by,decided_at ON elementor_reviews
WHEN OLD.decided_by IS NOT NULL AND (OLD.decided_by IS NOT NEW.decided_by OR OLD.decided_at IS NOT NEW.decided_at)
BEGIN SELECT RAISE(ABORT,'A draft decision cannot be reassigned'); END;
CREATE TRIGGER elementor_review_states BEFORE UPDATE OF state ON elementor_reviews
WHEN NOT (
  (OLD.state='review' AND NEW.state IN ('dismissed','creating')) OR
  (OLD.state IN ('creating','unconfirmed') AND NEW.state IN ('draft','unconfirmed')) OR
  (OLD.state IN ('draft','changed') AND NEW.state IN ('draft','changed'))
)
BEGIN SELECT RAISE(ABORT,'Invalid Elementor review transition'); END;
