ALTER TABLE ss_desktop_feedback ADD COLUMN IF NOT EXISTS idea_url text;
DO $migration$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
    GRANT UPDATE (idea_url) ON ss_desktop_feedback TO streamer_accounts_runtime;
  END IF;
END
$migration$;
