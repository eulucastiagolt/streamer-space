CREATE TABLE IF NOT EXISTS ss_site_seo (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  settings jsonb NOT NULL DEFAULT '{}',
  revision integer NOT NULL DEFAULT 0,
  updated_at timestamptz,
  updated_by text
);
INSERT INTO ss_site_seo(singleton) VALUES(true) ON CONFLICT DO NOTHING;
DO $migration$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT SELECT, UPDATE ON ss_site_seo TO streamer_accounts_runtime;
  END IF;
END
$migration$;
