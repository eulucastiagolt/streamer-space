DO $migration$
BEGIN
  CREATE TABLE IF NOT EXISTS public.ss_youtube_daily (
    day date PRIMARY KEY,
    videos bigint NOT NULL DEFAULT 0,
    streams bigint NOT NULL DEFAULT 0
  );
  CREATE OR REPLACE FUNCTION public.ss_count_youtube() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
  BEGIN
    INSERT INTO public.ss_youtube_daily AS d(day, videos, streams)
      VALUES ((statement_timestamp() AT TIME ZONE 'America/Los_Angeles')::date,
              1, (NEW.stream_until IS NOT NULL)::int)
      ON CONFLICT (day) DO UPDATE SET videos=d.videos+1, streams=d.streams+excluded.streams;
    RETURN NEW;
  END
  $fn$;
  CREATE OR REPLACE TRIGGER ss_youtube_usage
    AFTER INSERT ON public.streamer_youtube_requests
    FOR EACH ROW EXECUTE FUNCTION public.ss_count_youtube();
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT SELECT ON public.ss_youtube_daily TO streamer_accounts_runtime;
  END IF;
END
$migration$;
