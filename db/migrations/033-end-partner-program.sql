ALTER TABLE public.ss_partners ADD COLUMN IF NOT EXISTS program_ended_at timestamptz;

DO $migration$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT UPDATE(program_ended_at) ON public.ss_partners TO streamer_accounts_runtime;
  END IF;
END
$migration$;
