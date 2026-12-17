DO $migration$
BEGIN
  CREATE TABLE IF NOT EXISTS ss_privacy_requests (
    id uuid PRIMARY KEY,
    account_id text CHECK (account_id ~ '^[0-9a-f]{64}$'),
    receipt_hash text UNIQUE CHECK (receipt_hash ~ '^[0-9a-f]{64}$'),
    kind text NOT NULL CHECK (kind IN ('access', 'correction', 'deletion', 'other')),
    contact varchar(254),
    details varchar(1000) NOT NULL,
    status text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'verification', 'review', 'closed')),
    response varchar(1000) CHECK (account_id IS NOT NULL OR response IS NULL),
    updated_by text CHECK (updated_by ~ '^[0-9a-f]{64}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (account_id IS NOT NULL OR receipt_hash IS NOT NULL)
  );

  CREATE INDEX IF NOT EXISTS ss_privacy_requests_account ON ss_privacy_requests (account_id, created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS ss_privacy_one_pending_deletion ON ss_privacy_requests (account_id)
    WHERE kind='deletion' AND status<>'closed';
  CREATE INDEX IF NOT EXISTS ss_privacy_requests_status ON ss_privacy_requests (status, created_at);

  CREATE TABLE IF NOT EXISTS ss_privacy_downloads (
    token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    account_id text NOT NULL CHECK (account_id ~ '^[0-9a-f]{64}$'),
    expires_at timestamptz NOT NULL
  );

  CREATE INDEX IF NOT EXISTS ss_privacy_downloads_expiry ON ss_privacy_downloads (expires_at);

  REVOKE ALL ON ss_privacy_requests, ss_privacy_downloads FROM PUBLIC;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT ON ss_privacy_requests TO streamer_accounts_runtime;
    GRANT UPDATE (status, response, updated_by, updated_at) ON ss_privacy_requests TO streamer_accounts_runtime;
    GRANT SELECT, INSERT, DELETE ON ss_privacy_downloads TO streamer_accounts_runtime;
  END IF;
END
$migration$;
