INSERT OR IGNORE INTO organizations (id, name, slug)
VALUES ('webxni', 'WebXNI', 'webxni');

INSERT OR IGNORE INTO users (id, email, display_name, status)
VALUES ('user-webxni-admin', 'emarketwizdigit@gmail.com', 'WebXNI Administrator', 'active');

INSERT OR IGNORE INTO memberships (id, user_id, business_id, organization_id, role)
VALUES ('membership-webxni-admin', 'user-webxni-admin', NULL, 'webxni', 'webxni_admin');

INSERT OR IGNORE INTO businesses (id, organization_id, name, slug, industry, status)
VALUES
  ('daniels', 'webxni', 'Daniel''s Lock & Key', 'daniels', 'Locksmith', 'active'),
  ('caliview', 'webxni', 'Cali View Builders', 'caliview', 'General Contractor', 'active'),
  ('gabis', 'webxni', 'Gabis Locksmith Services', 'gabis', 'Locksmith', 'setup');

INSERT OR IGNORE INTO websites (
  id,
  business_id,
  name,
  canonical_domain,
  repository_full_name,
  adapter,
  cloudflare_project,
  status
)
VALUES
  ('daniels-main', 'daniels', 'Daniel''s Lock & Key', 'danielslockkey.com', 'marvinesu/daniellock-key', 'astro-structured', 'daniels-lock-key-preview', 'active'),
  ('caliview-main', 'caliview', 'Cali View Builders', 'caliviewbuilders.com', 'caliviewbuilders/website', 'astro-structured', 'caliview-builders', 'active'),
  ('caliview-landscape', 'caliview', 'Cali View Landscape', 'caliviewlandscape.com', 'caliviewbuilders/caliview-landscape', 'astro-structured', 'caliview-landscape-production', 'active'),
  ('caliview-roofing', 'caliview', 'CV Roofing & Waterproofing', 'cvroofingwaterproofing.com', 'caliviewbuilders/cv-roofing-waterproofing', 'astro-structured', 'cv-roofing-waterproofing-production', 'active'),
  ('gabis-main', 'gabis', 'Gabis Locksmith Services', 'gabislocksmithservices.com', 'marvinesu/gabis-locksmith-services', 'static-html', 'gabis-locksmith-services', 'attention');
