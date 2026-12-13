DO $migration$
BEGIN
  CREATE TABLE IF NOT EXISTS ss_stripe_customers (
    account_id text PRIMARY KEY CHECK (account_id ~ '^[0-9a-f]{64}$'),
    customer_id text NOT NULL UNIQUE CHECK (customer_id ~ '^cus_[a-zA-Z0-9]+$')
  );

  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
    GRANT SELECT, INSERT ON ss_stripe_customers TO streamer_accounts_runtime;
  END IF;
END
$migration$;
