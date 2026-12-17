-- Public registry dates are suggestions only. An owner sets any actual
-- dates and pause policy separately via site_operations.
CREATE TABLE registry_checks (
  website_id TEXT PRIMARY KEY REFERENCES websites(id),
  domain TEXT NOT NULL,
  registered_domain TEXT NOT NULL,
  expires_on TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  source TEXT NOT NULL
);

-- Cloudflare edge and browser observations are separate from Google
-- properties and lab measurements. No visitor-level events or URLs.
CREATE TABLE cloudflare_reports (
  id TEXT PRIMARY KEY,
  website_id TEXT NOT NULL REFERENCES websites(id),
  domain TEXT NOT NULL,
  hosts TEXT NOT NULL CHECK(json_valid(hosts)),
  origin TEXT NOT NULL CHECK(origin IN ('operator','connection')),
  starts TEXT NOT NULL, ends TEXT NOT NULL,
  period_days INTEGER NOT NULL CHECK(period_days IN (7,28,90)),
  report TEXT NOT NULL CHECK(json_valid(report)),
  checksum TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  UNIQUE(website_id,domain,hosts,origin,starts,ends,period_days)
);
CREATE INDEX cloudflare_by_site ON cloudflare_reports(website_id,domain,period_days,ends DESC,captured_at DESC);

-- Each live response is an independent dated observation. Never infer
-- present status from an estimated, historical 404 or 5xx count.
CREATE TABLE site_route_checks (
  website_id TEXT NOT NULL REFERENCES websites(id),
  domain TEXT NOT NULL,
  path TEXT NOT NULL,
  http_status INTEGER NOT NULL CHECK(http_status BETWEEN 100 AND 599),
  checked_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('operator','worker')),
  PRIMARY KEY(website_id,domain,path)
);
