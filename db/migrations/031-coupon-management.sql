ALTER TABLE public.ss_passes ADD COLUMN IF NOT EXISTS archived_at timestamptz
  CHECK (archived_at IS NULL OR (kind='Cupom' AND disabled_at IS NOT NULL));

DO $migration$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT UPDATE(archived_at,digest,label,benefit,days,email,notes,max_uses,expires_at), DELETE
      ON public.ss_passes TO streamer_accounts_runtime;
  END IF;
END
$migration$;
