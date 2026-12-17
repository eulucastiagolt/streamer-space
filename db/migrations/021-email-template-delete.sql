DO $migration$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
    GRANT DELETE ON public.ss_email_templates TO streamer_accounts_runtime;
  END IF;
END
$migration$;
