-- Follow-ups use the calendar windows fixed at review time. Backoff keeps an
-- unavailable provider from blocking other sites. Legacy snapshots stay intact.
ALTER TABLE measurement_baselines ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE measurement_baselines ADD COLUMN retry_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE measurement_baselines ADD COLUMN lease TEXT;
ALTER TABLE measurement_baselines ADD COLUMN message TEXT;
ALTER TABLE measurement_baselines ADD COLUMN stopped_at TEXT;
CREATE INDEX follow_up_queue ON measurement_baselines(measured_at,stopped_at,retry_at,due_on);
CREATE INDEX impact_history ON measurement_baselines(website_id,created_at DESC);
CREATE TRIGGER stop_deleted_measurements AFTER UPDATE OF state ON site_operations
 WHEN NEW.state='deleted'
 BEGIN
  UPDATE measurement_baselines SET stopped_at=CURRENT_TIMESTAMP,lease=NULL,message='Stopped when this website moved to Trash'
   WHERE website_id=NEW.website_id AND measured_at IS NULL AND stopped_at IS NULL;
 END;
