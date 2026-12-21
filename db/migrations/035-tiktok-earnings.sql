CREATE TABLE IF NOT EXISTS public.ss_tiktok_earnings (
  account_id text NOT NULL REFERENCES public.ss_tiktok_live(account_id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  session_id text NOT NULL CHECK (length(session_id) BETWEEN 1 AND 128),
  day date NOT NULL,
  coins integer NOT NULL CHECK (coins > 0),
  micros_per_coin integer NOT NULL CHECK (micros_per_coin BETWEEN 1 AND 1000000),
  PRIMARY KEY (account_id, revision, session_id, day)
);
CREATE INDEX IF NOT EXISTS ss_tiktok_earnings_period ON public.ss_tiktok_earnings(account_id, revision, day);
REVOKE ALL ON public.ss_tiktok_earnings FROM PUBLIC;
DO $migration$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.ss_tiktok_earnings TO streamer_accounts_runtime;
  END IF;
END
$migration$;
