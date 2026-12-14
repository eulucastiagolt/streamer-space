DO $migration$
BEGIN
  CREATE TABLE IF NOT EXISTS public.ss_admins (
    account_id text PRIMARY KEY CHECK (account_id ~ '^[a-f0-9]{64}$'),
    granted_at timestamptz NOT NULL DEFAULT now()
  );
  REVOKE ALL ON public.ss_admins FROM PUBLIC;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    REVOKE ALL ON public.ss_admins FROM streamer_accounts_runtime;
    GRANT SELECT ON public.ss_admins TO streamer_accounts_runtime;
  END IF;
END
$migration$;
