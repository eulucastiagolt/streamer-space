CREATE TABLE IF NOT EXISTS public.ss_overlay_revocations (
  id uuid PRIMARY KEY,
  generation uuid NOT NULL DEFAULT gen_random_uuid(),
  queued_at timestamptz NOT NULL DEFAULT now(),
  html boolean NOT NULL DEFAULT true
);
CREATE OR REPLACE FUNCTION public.ss_html_overlay_revoke() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  INSERT INTO public.ss_overlay_revocations(id,html) VALUES(OLD.id,true)
    ON CONFLICT(id) DO UPDATE SET generation=gen_random_uuid(),queued_at=now(),html=true;
  RETURN NULL;
END
$$;
CREATE OR REPLACE TRIGGER ss_html_overlay_changed AFTER DELETE OR UPDATE OF nonce ON public.ss_overlays
  FOR EACH ROW WHEN (OLD.nonce IS NOT NULL AND OLD.slot LIKE 'html-%')
  EXECUTE FUNCTION public.ss_html_overlay_revoke();
REVOKE ALL ON public.ss_overlay_revocations FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ss_html_overlay_revoke() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT SELECT,DELETE ON public.ss_overlay_revocations TO streamer_accounts_runtime;
  END IF;
END
$$;
