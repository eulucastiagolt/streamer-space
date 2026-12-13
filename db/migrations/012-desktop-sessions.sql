DO $migration$
BEGIN
  CREATE TABLE IF NOT EXISTS ss_device_sessions (
    id uuid PRIMARY KEY,
    account_id text NOT NULL REFERENCES streamer_accounts(id) ON DELETE CASCADE,
    refresh_hash text NOT NULL UNIQUE CHECK (refresh_hash ~ '^[0-9a-f]{64}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '90 days'
  );
  CREATE INDEX IF NOT EXISTS ss_device_sessions_account ON ss_device_sessions(account_id);
  CREATE INDEX IF NOT EXISTS ss_device_sessions_expiry ON ss_device_sessions(expires_at);

  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT, DELETE ON ss_device_sessions TO streamer_accounts_runtime;
  END IF;
END
$migration$;
