CREATE TABLE IF NOT EXISTS public.ss_overlay_pilots (
  account_id text PRIMARY KEY REFERENCES public.streamer_accounts(id) ON DELETE CASCADE,
  subject uuid UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS public.ss_overlay_revocations (
  id uuid PRIMARY KEY,
  generation uuid NOT NULL DEFAULT gen_random_uuid(),
  queued_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ss_overlay_revocations ADD COLUMN IF NOT EXISTS html boolean NOT NULL DEFAULT false;
CREATE OR REPLACE VIEW public.ss_overlay_access AS
  SELECT p.account_id, p.subject, (u.id IS NOT NULL AND
    NOT coalesce((to_jsonb(u)->>'banned')::boolean,false) AND
    to_jsonb(u)->>'deletedAt' IS NULL) AS active
  FROM public.ss_overlay_pilots p LEFT JOIN neon_auth."user" u ON u.id=p.subject;

CREATE OR REPLACE FUNCTION public.ss_overlay_revoke() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME='ss_overlay_pilots' THEN
    UPDATE public.ss_overlays SET nonce=NULL,room='[]',revision=revision+1,expires_at=NULL
      WHERE account_id=OLD.account_id AND (slot IN ('chat-principal','ticker') OR slot LIKE 'widget-%' OR slot LIKE 'html-%');
  ELSIF (OLD.slot IN ('chat-principal','ticker') OR OLD.slot LIKE 'widget-%' OR OLD.slot LIKE 'html-%') AND OLD.nonce IS NOT NULL THEN
    INSERT INTO public.ss_overlay_revocations(id,html) VALUES(OLD.id,OLD.slot LIKE 'html-%')
      ON CONFLICT(id) DO UPDATE SET html=EXCLUDED.html,generation=gen_random_uuid(),queued_at=now();
  END IF;
  RETURN NULL;
END
$$;
CREATE OR REPLACE TRIGGER ss_overlay_access_removed AFTER DELETE OR UPDATE ON public.ss_overlay_pilots
  FOR EACH ROW EXECUTE FUNCTION public.ss_overlay_revoke();
CREATE OR REPLACE TRIGGER ss_overlay_changed AFTER DELETE OR UPDATE OF nonce ON public.ss_overlays
  FOR EACH ROW EXECUTE FUNCTION public.ss_overlay_revoke();

REVOKE ALL ON public.ss_overlay_pilots,public.ss_overlay_revocations,public.ss_overlay_access FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ss_overlay_revoke() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT SELECT ON public.ss_overlay_access TO streamer_accounts_runtime;
    GRANT SELECT,DELETE ON public.ss_overlay_revocations TO streamer_accounts_runtime;
  END IF;
END
$$;
