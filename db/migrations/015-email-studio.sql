DO $migration$
BEGIN
CREATE TABLE IF NOT EXISTS public.ss_email_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('transactional', 'marketing')),
  content jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ss_email_events (
  event_key text PRIMARY KEY CHECK (event_key IN ('agency.invited', 'checkout.abandoned')),
  template_id uuid NOT NULL REFERENCES public.ss_email_templates,
  content jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS public.ss_checkout_leads (
  account_id text NOT NULL CHECK (account_id ~ '^[a-f0-9]{64}$'),
  live boolean NOT NULL,
  email text NOT NULL,
  plan text NOT NULL CHECK (plan IN ('monthly', 'annual')),
  checkout_id text NOT NULL CHECK (checkout_id ~ '^cs_(test|live)_[a-zA-Z0-9]+$'),
  authorized_at timestamptz NOT NULL DEFAULT now(),
  unsubscribe_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  opted_out_at timestamptz,
  attempted_at timestamptz,
  sent_at timestamptz,
  PRIMARY KEY (account_id, live)
);

CREATE TABLE IF NOT EXISTS public.ss_email_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  resend_id text NOT NULL UNIQUE,
  segment_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  attempted_at timestamptz,
  sent_at timestamptz
);

REVOKE ALL ON public.ss_email_templates, public.ss_email_events, public.ss_checkout_leads, public.ss_email_campaigns FROM PUBLIC;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON public.ss_email_templates, public.ss_checkout_leads TO streamer_accounts_runtime;
    GRANT SELECT, INSERT, UPDATE ON public.ss_email_campaigns TO streamer_accounts_runtime;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.ss_email_events TO streamer_accounts_runtime;
  END IF;
END
$migration$;
