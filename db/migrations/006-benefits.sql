DO $migration$
BEGIN
  CREATE TABLE IF NOT EXISTS ss_benefits (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL UNIQUE CHECK(length(trim(name)) BETWEEN 1 AND 80),
    days int NOT NULL CHECK(days IN (0,30,90,365))
  );
  ALTER TABLE ss_passes ALTER COLUMN partner DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS benefit uuid REFERENCES ss_benefits;
  ALTER TABLE ss_partners ADD COLUMN IF NOT EXISTS benefit uuid REFERENCES ss_benefits,
    ADD COLUMN IF NOT EXISTS coupon uuid REFERENCES ss_passes;
  -- Preserve legacy quotas and durations.
  INSERT INTO ss_benefits(name,days)
    SELECT DISTINCT 'Pro · ' || CASE WHEN days=0 THEN 'Vitalício' ELSE days || ' dias' END,days
    FROM ss_passes WHERE kind='Cupom' AND benefit IS NULL ON CONFLICT DO NOTHING;
  UPDATE ss_passes c SET benefit=b.id FROM ss_benefits b
    WHERE c.kind='Cupom' AND c.benefit IS NULL AND c.days=b.days
    AND b.name='Pro · ' || CASE WHEN c.days=0 THEN 'Vitalício' ELSE c.days || ' dias' END;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT ON ss_benefits TO streamer_accounts_runtime;
    GRANT UPDATE(benefit,coupon) ON ss_partners TO streamer_accounts_runtime;
  END IF;
END
$migration$;
