DO $migration$
BEGIN
  ALTER TABLE ss_device_codes
    ADD COLUMN IF NOT EXISTS device_name varchar(64);

  ALTER TABLE ss_device_sessions
    ADD COLUMN IF NOT EXISTS device_name varchar(64),
    ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;

  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT UPDATE (last_seen_at) ON ss_device_sessions TO streamer_accounts_runtime;
  END IF;
END
$migration$;
