CREATE TABLE IF NOT EXISTS ss_affiliates (
  account_id text PRIMARY KEY CHECK (account_id ~ '^[a-f0-9]{64}$'),
  code text UNIQUE NOT NULL CHECK (code ~ '^[A-F0-9]{12}$'),
  pro_until timestamptz
);
CREATE TABLE IF NOT EXISTS ss_referral_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  days integer NOT NULL CHECK (days BETWEEN 1 AND 365),
  started_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS ss_campaign_active ON ss_referral_campaigns ((true)) WHERE stopped_at IS NULL;
CREATE TABLE IF NOT EXISTS ss_referrals (
  buyer text PRIMARY KEY CHECK (buyer ~ '^[a-f0-9]{64}$'),
  affiliate text NOT NULL REFERENCES ss_affiliates(account_id) CHECK (buyer <> affiliate),
  linked_at timestamptz NOT NULL DEFAULT now(),
  pending_until timestamptz,
  checked_at timestamptz,
  campaign uuid REFERENCES ss_referral_campaigns,
  checkout text UNIQUE,
  credited_at timestamptz,
  redeemed_at timestamptz,
  CHECK (campaign IS NULL OR checkout IS NOT NULL),
  CHECK ((checkout IS NULL) = (credited_at IS NULL)),
  CHECK (redeemed_at IS NULL OR credited_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ss_referral_owner ON ss_referrals(affiliate);
CREATE INDEX IF NOT EXISTS ss_referral_queue ON ss_referrals(checked_at) WHERE pending_until IS NOT NULL;
DO $migration$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON ss_affiliates, ss_referrals, ss_referral_campaigns TO streamer_accounts_runtime;
  END IF;
END
$migration$;
