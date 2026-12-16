-- Only the per-source HMAC verifier creates these records. The canonical
-- customer contact stays in leads, without raw HTTP headers or recordings.
CREATE TABLE lead_sources (
  website_id TEXT NOT NULL REFERENCES websites(id),
  kind TEXT NOT NULL CHECK(kind IN ('form','call')),
  generation TEXT NOT NULL, domain TEXT NOT NULL, label TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_by TEXT NOT NULL,
  PRIMARY KEY(website_id,kind)
);
CREATE TABLE lead_receipts (
  lead_id TEXT PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id),
  kind TEXT NOT NULL CHECK(kind IN ('form','call')),
  event_id TEXT NOT NULL, generation TEXT NOT NULL, payload_hash TEXT NOT NULL,
  path TEXT NOT NULL, campaign TEXT, call_status TEXT, duration_seconds INTEGER,
  occurred_at TEXT, received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(website_id,kind,event_id)
);
CREATE INDEX recent_lead_receipts ON lead_receipts(website_id,received_at DESC);
CREATE TRIGGER signed_source_current BEFORE INSERT ON lead_receipts WHEN NOT EXISTS(
  SELECT 1 FROM lead_sources s JOIN operational_sites w ON s.website_id=w.id AND w.canonical_domain=s.domain
    JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
    JOIN leads l ON l.website_id=w.id AND l.business_id=w.business_id
   WHERE l.id=NEW.lead_id AND s.website_id=NEW.website_id AND s.kind=NEW.kind AND s.generation=NEW.generation
)
BEGIN SELECT RAISE(ABORT,'Lead source no longer available'); END;
CREATE TABLE lead_delivery_settings (
  website_id TEXT PRIMARY KEY REFERENCES websites(id),generation TEXT NOT NULL,
  recipient TEXT NOT NULL REFERENCES users(id),sender TEXT NOT NULL,domain TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_by TEXT NOT NULL
);
CREATE TABLE lead_deliveries (
  id TEXT PRIMARY KEY, lead_id TEXT UNIQUE NOT NULL REFERENCES lead_receipts(lead_id) ON DELETE CASCADE,
  website_id TEXT NOT NULL REFERENCES websites(id),generation TEXT NOT NULL,
  provider_id TEXT,attempts INTEGER NOT NULL DEFAULT 0,checks INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK(status IN ('queued','sending','accepted','delayed','delivered','bounced','failed','unconfirmed','canceled')),
  next_at INTEGER NOT NULL DEFAULT (unixepoch()),last_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX pending_lead_notifications ON lead_deliveries(status,next_at);
CREATE TRIGGER queue_lead_notification AFTER INSERT ON lead_receipts
BEGIN
 INSERT INTO lead_deliveries(id,lead_id,website_id,generation,status)
 SELECT lower(hex(randomblob(16))),NEW.lead_id,NEW.website_id,d.generation,'queued' FROM lead_delivery_settings d
 WHERE d.website_id=NEW.website_id;
END;
CREATE TRIGGER cancel_old_deliveries AFTER DELETE ON lead_delivery_settings
BEGIN
 UPDATE lead_deliveries SET status='canceled',updated_at=CURRENT_TIMESTAMP,last_error='Connection revoked'
  WHERE generation=OLD.generation AND website_id=OLD.website_id AND status IN ('queued','sending','accepted','delayed');
END;
CREATE TRIGGER pause_lead_delivery AFTER UPDATE OF state ON site_operations
WHEN NEW.state IN ('paused','deleted')
BEGIN
 DELETE FROM lead_delivery_settings WHERE website_id=NEW.website_id;
 DELETE FROM site_credentials WHERE scope=NEW.website_id AND provider='lead-resend';
 DELETE FROM lead_sources WHERE website_id=NEW.website_id AND NEW.state='deleted';
 DELETE FROM site_credentials WHERE scope=NEW.website_id AND NEW.state='deleted' AND provider IN ('intake-form','intake-call');
END;
