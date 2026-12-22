DO $migration$
BEGIN
  IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public'
    AND table_name='ss_tiktok_earnings' AND column_name='archived_usd_brl_micros') THEN
    ALTER TABLE public.ss_tiktok_earnings RENAME COLUMN archived_usd_brl_micros TO usd_brl_micros;
  END IF;
END
$migration$;
ALTER TABLE public.ss_tiktok_earnings
  ADD COLUMN IF NOT EXISTS usd_brl_micros integer CHECK (usd_brl_micros BETWEEN 1 AND 100000000);
