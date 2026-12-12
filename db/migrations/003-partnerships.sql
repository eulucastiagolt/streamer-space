DO $migration$
BEGIN
  CREATE TABLE IF NOT EXISTS ss_partners (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 80),
    kind text NOT NULL CHECK (kind IN ('Agência','Streamer','Embaixador','Campanha','Equipe')),
    capacity int NOT NULL CHECK (capacity BETWEEN 1 AND 10000),
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS ss_passes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    partner uuid NOT NULL REFERENCES ss_partners,
    kind text NOT NULL CHECK (kind IN ('Cupom','Convite')),
    digest text NOT NULL UNIQUE,
    label text NOT NULL,
    email text,
    notes text NOT NULL DEFAULT '',
    days int NOT NULL CHECK (days IN (0,30,90,365)),
    max_uses int NOT NULL CHECK (max_uses BETWEEN 1 AND 10000 AND (kind='Cupom' OR max_uses=1)),
    expires_at timestamptz NOT NULL,
    disabled_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS ss_grants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    pass uuid NOT NULL REFERENCES ss_passes,
    account_id text NOT NULL CHECK (account_id ~ '^[a-f0-9]{64}$'),
    issued_at timestamptz NOT NULL DEFAULT now(),
    ends_at timestamptz,
    revoked_at timestamptz,
    UNIQUE(pass,account_id)
  );
  CREATE INDEX IF NOT EXISTS ss_grants_account ON ss_grants(account_id) WHERE revoked_at IS NULL;
  CREATE TABLE IF NOT EXISTS ss_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor text NOT NULL, action text NOT NULL, target uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT ON ss_partners,ss_passes,ss_grants,ss_audit TO streamer_accounts_runtime;
    GRANT UPDATE(disabled_at) ON ss_passes TO streamer_accounts_runtime;
    GRANT UPDATE(revoked_at) ON ss_grants TO streamer_accounts_runtime;
  END IF;
END
$migration$;
