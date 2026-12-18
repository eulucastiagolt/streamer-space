ALTER TABLE public.ss_passes ADD COLUMN IF NOT EXISTS recipient_account_id text
  CHECK (recipient_account_id IS NULL OR (
    kind = 'Convite' AND partner IS NULL AND benefit IS NULL AND recipient_account_id ~ '^[a-f0-9]{64}$'
  ));
