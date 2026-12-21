ALTER TABLE public.ss_partners ADD COLUMN IF NOT EXISTS program_pauses tstzmultirange NOT NULL DEFAULT '{}';

DO $migration$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT UPDATE(program_pauses) ON public.ss_partners TO streamer_accounts_runtime;
  END IF;
END
$migration$;
