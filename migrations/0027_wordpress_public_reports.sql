-- An inventory of publicly listed posts is independent of WordPress
-- credentials. Store only the latest bounded sample per site and domain.
CREATE TABLE wordpress_public_reports (
  website_id TEXT NOT NULL REFERENCES websites(id),
  domain TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('worker','operator')),
  report TEXT NOT NULL CHECK(json_valid(report) AND json_extract(report,'$.domain') IS domain
    AND json_type(report,'$.rows') IS 'array' AND json_array_length(report,'$.rows')<=100),
  checksum TEXT NOT NULL CHECK(length(checksum)=64),
  checked_at TEXT NOT NULL,
  PRIMARY KEY(website_id,domain)
);
