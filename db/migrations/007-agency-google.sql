DO $migration$
BEGIN
  ALTER TABLE ss_agencies ADD COLUMN IF NOT EXISTS activated_at timestamptz;
  UPDATE ss_agencies SET activated_at=created_at WHERE activated_at IS NULL AND password_hash IS NOT NULL;
END
$migration$;
