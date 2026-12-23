UPDATE public.ss_overlays SET room='[]', expires_at=NULL, revision=revision+1 WHERE expires_at IS NOT NULL;
REVOKE SELECT, INSERT, UPDATE ON public.ss_overlays FROM streamer_accounts_runtime;
