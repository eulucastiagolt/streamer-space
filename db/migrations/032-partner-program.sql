ALTER TABLE public.ss_partners
  ADD COLUMN IF NOT EXISTS account_id text UNIQUE CHECK (account_id ~ '^[a-f0-9]{64}$'),
  ADD COLUMN IF NOT EXISTS commission_recurring boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS commission_bps integer NOT NULL DEFAULT 1000 CHECK (commission_bps BETWEEN 0 AND 10000);

CREATE TABLE IF NOT EXISTS public.ss_partner_connect (
  partner uuid NOT NULL REFERENCES public.ss_partners,
  live boolean NOT NULL,
  stripe_id text NOT NULL UNIQUE CHECK (stripe_id ~ '^acct_[A-Za-z0-9]+$'),
  PRIMARY KEY (partner,live)
);

CREATE TABLE IF NOT EXISTS public.ss_partner_commissions (
  live boolean NOT NULL,
  invoice text NOT NULL CHECK (invoice ~ '^in_[A-Za-z0-9]+$'),
  partner uuid NOT NULL REFERENCES public.ss_partners,
  bps integer NOT NULL CHECK (bps BETWEEN 1 AND 10000),
  charge text UNIQUE,
  net integer,
  amount integer CHECK (amount >= 0),
  transfer text UNIQUE,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','paid','review','skipped')),
  created_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  PRIMARY KEY (live,invoice)
);
CREATE INDEX IF NOT EXISTS ss_commissions_pending ON public.ss_partner_commissions(live,checked_at) WHERE state='pending';

DO $migration$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT UPDATE(account_id,commission_bps,commission_recurring) ON public.ss_partners TO streamer_accounts_runtime;
    GRANT SELECT, INSERT, UPDATE(charge,net,amount,transfer,state,checked_at) ON public.ss_partner_commissions TO streamer_accounts_runtime;
    GRANT SELECT, INSERT ON public.ss_partner_connect TO streamer_accounts_runtime;
  END IF;
END
$migration$;
