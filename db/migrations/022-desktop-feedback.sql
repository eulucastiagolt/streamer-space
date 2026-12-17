DO $migration$
BEGIN
  CREATE TABLE IF NOT EXISTS ss_desktop_feedback (
    id uuid PRIMARY KEY,
    account_id text NOT NULL CHECK (account_id ~ '^[0-9a-f]{64}$'),
    subject varchar(120) NOT NULL,
    status varchar(80) NOT NULL DEFAULT 'Recebido' CHECK (length(btrim(status)) > 0),
    reply varchar(2000),
    created_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE INDEX IF NOT EXISTS ss_desktop_feedback_account_created
    ON ss_desktop_feedback (account_id, created_at DESC, id DESC);

  REVOKE ALL ON ss_desktop_feedback FROM PUBLIC;

  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT ON ss_desktop_feedback TO streamer_accounts_runtime;
  END IF;
END
$migration$;
