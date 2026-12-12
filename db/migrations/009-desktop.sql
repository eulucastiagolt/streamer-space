DO $migration$
BEGIN
CREATE TABLE IF NOT EXISTS ss_device_codes (
  device_hash text PRIMARY KEY,
  user_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  next_poll timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','denied','used')),
  account_id text REFERENCES streamer_accounts(id),
  CHECK ((state = 'approved') = (account_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ss_device_expiry ON ss_device_codes(expires_at);

CREATE TABLE IF NOT EXISTS ss_device_limits (
  bucket text PRIMARY KEY,
  attempts integer NOT NULL,
  resets_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS ss_device_reset ON ss_device_limits(resets_at);

  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ss_device_codes, ss_device_limits TO streamer_accounts_runtime;
  END IF;
END
$migration$;
