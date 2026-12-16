DO $migration$
BEGIN
  CREATE TABLE IF NOT EXISTS public.ss_api_account_daily (
    day date NOT NULL,
    account_id text NOT NULL CHECK (account_id ~ '^[0-9a-f]{64}$'),
    tts_characters bigint NOT NULL DEFAULT 0 CHECK (tts_characters >= 0),
    youtube_requests bigint NOT NULL DEFAULT 0 CHECK (youtube_requests >= 0),
    youtube_streams bigint NOT NULL DEFAULT 0 CHECK (youtube_streams BETWEEN 0 AND youtube_requests),
    PRIMARY KEY (account_id, day)
  );

  CREATE INDEX IF NOT EXISTS ss_api_account_daily_day ON public.ss_api_account_daily (day);

  CREATE OR REPLACE FUNCTION public.ss_count_account_tts() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
  DECLARE
    account text := current_setting('streamer.tts_account_id', true);
  BEGIN
    IF account IS NOT NULL AND account ~ '^[0-9a-f]{64}$' THEN
      INSERT INTO public.ss_api_account_daily AS usage (day, account_id, tts_characters)
        VALUES ((now() AT TIME ZONE 'America/Los_Angeles')::date, account, NEW.reserved - OLD.reserved)
        ON CONFLICT (account_id, day) DO UPDATE
        SET tts_characters = usage.tts_characters + excluded.tts_characters;
    END IF;
    RETURN NEW;
  END
  $fn$;

  CREATE OR REPLACE TRIGGER ss_account_tts_usage
    AFTER UPDATE OF reserved ON public.ss_tts_monthly
    FOR EACH ROW WHEN (NEW.reserved > OLD.reserved)
    EXECUTE FUNCTION public.ss_count_account_tts();

  CREATE OR REPLACE FUNCTION public.ss_count_account_youtube() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
  BEGIN
    INSERT INTO public.ss_api_account_daily AS usage (day, account_id, youtube_requests, youtube_streams)
      VALUES ((statement_timestamp() AT TIME ZONE 'America/Los_Angeles')::date,
              NEW.account_id, 1, (NEW.stream_until IS NOT NULL)::int)
      ON CONFLICT (account_id, day) DO UPDATE
      SET youtube_requests = usage.youtube_requests + excluded.youtube_requests,
          youtube_streams = usage.youtube_streams + excluded.youtube_streams;
    RETURN NEW;
  END
  $fn$;

  CREATE OR REPLACE TRIGGER ss_account_youtube_usage
    AFTER INSERT ON public.streamer_youtube_requests
    FOR EACH ROW WHEN (NEW.account_id ~ '^[0-9a-f]{64}$')
    EXECUTE FUNCTION public.ss_count_account_youtube();

  REVOKE ALL ON FUNCTION public.ss_count_account_tts(), public.ss_count_account_youtube() FROM PUBLIC;

  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
    GRANT SELECT ON public.ss_api_account_daily TO streamer_accounts_runtime;
  END IF;
END
$migration$;
