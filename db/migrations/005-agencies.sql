DO $migration$
BEGIN
CREATE TABLE IF NOT EXISTS ss_agencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  email text NOT NULL UNIQUE,
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 10000),
  manage_members boolean NOT NULL DEFAULT true,
  pro_enabled boolean NOT NULL DEFAULT false,
  pro_days integer NOT NULL DEFAULT 30 CHECK (pro_days IN (0,30,90,365)),
  enabled boolean NOT NULL DEFAULT true,
  password_hash text,
  session_version uuid NOT NULL DEFAULT gen_random_uuid(),
  activation_hash text UNIQUE,
  activation_expires timestamptz,
  login_window timestamptz NOT NULL DEFAULT now(),
  login_attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ss_agency_members (
  agency_id uuid NOT NULL REFERENCES ss_agencies(id),
  email text NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,email)
);
CREATE INDEX IF NOT EXISTS ss_agency_members_email ON ss_agency_members(email);
CREATE TABLE IF NOT EXISTS ss_agency_identities (
  account_id text PRIMARY KEY,
  email text NOT NULL
);
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON ss_agencies TO streamer_accounts_runtime;
    GRANT SELECT, INSERT, DELETE ON ss_agency_members TO streamer_accounts_runtime;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ss_agency_identities TO streamer_accounts_runtime;
  END IF;
END
$migration$;
