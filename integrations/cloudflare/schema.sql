-- Use a dedicated state binding for each site and environment.
CREATE TABLE IF NOT EXISTS webxni_runtime (
  host TEXT PRIMARY KEY, version TEXT NOT NULL, policy TEXT NOT NULL CHECK(json_valid(policy))
);
