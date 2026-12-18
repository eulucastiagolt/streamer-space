CREATE TABLE IF NOT EXISTS public.ss_tiktok_live (
  account_id text PRIMARY KEY CHECK (account_id ~ '^[0-9a-f]{64}$'),
  username text CHECK (username ~ '^[a-z0-9_.-]{1,64}$'),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  next_change_at bigint,
  CHECK ((revision = 0) = (username IS NULL))
);
REVOKE ALL ON public.ss_tiktok_live FROM PUBLIC;
DO $migration$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON public.ss_tiktok_live TO streamer_accounts_runtime;
  END IF;
END
$migration$;
