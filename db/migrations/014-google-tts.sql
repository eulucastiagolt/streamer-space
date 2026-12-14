DO $$
BEGIN
  -- No automatic rollover. Only an operator may attest the external allocation.
  CREATE TABLE IF NOT EXISTS ss_tts_monthly (
    month_start date PRIMARY KEY CHECK (extract(day from month_start) = 1),
    external_ceiling integer NOT NULL CHECK (external_ceiling BETWEEN 0 AND 4000000),
    reserved integer NOT NULL DEFAULT 0 CHECK (reserved BETWEEN 0 AND 3800000),
    verified_until timestamptz NOT NULL,
    female_ok boolean NOT NULL DEFAULT false,
    male_ok boolean NOT NULL DEFAULT false,
    exhausted boolean NOT NULL DEFAULT false
  );
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
    GRANT SELECT, UPDATE (reserved, female_ok, male_ok, exhausted) ON ss_tts_monthly TO streamer_accounts_runtime;
  END IF;
END $$;
