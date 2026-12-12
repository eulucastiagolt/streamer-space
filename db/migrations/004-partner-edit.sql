DO $migration$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT UPDATE(name,kind,capacity) ON ss_partners TO streamer_accounts_runtime;
  END IF;
END
$migration$;
