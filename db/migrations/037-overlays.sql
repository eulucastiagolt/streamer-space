CREATE TABLE IF NOT EXISTS public.ss_overlays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id text NOT NULL REFERENCES public.streamer_accounts(id) ON DELETE CASCADE,
  slot text NOT NULL CHECK (slot ~ '^[a-z0-9_-]{1,64}$'),
  nonce text,
  revision bigint NOT NULL DEFAULT 0,
  room jsonb NOT NULL DEFAULT '[]',
  expires_at timestamptz,
  UNIQUE (account_id,slot)
);
CREATE INDEX IF NOT EXISTS ss_overlay_expiry ON public.ss_overlays(expires_at) WHERE expires_at IS NOT NULL;
REVOKE ALL ON public.ss_overlays FROM PUBLIC;
DO $migration$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON public.ss_overlays TO streamer_accounts_runtime;
  END IF;
END
$migration$;
