DO $migration$
BEGIN
  IF to_regclass('neon_auth."user"') IS NOT NULL
    AND EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
    GRANT USAGE ON SCHEMA neon_auth TO streamer_accounts_runtime;
    GRANT SELECT (id, name) ON neon_auth."user" TO streamer_accounts_runtime;
  END IF;
END
$migration$;
