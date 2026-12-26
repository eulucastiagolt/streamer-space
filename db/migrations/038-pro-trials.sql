CREATE TABLE IF NOT EXISTS ss_trial_release (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  activated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS ss_trial_legacy (account_id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS ss_trial_verified (
  account_id text PRIMARY KEY REFERENCES streamer_accounts ON DELETE CASCADE,
  email_hash text NOT NULL
);
CREATE TABLE IF NOT EXISTS ss_pro_campaigns (
  id text PRIMARY KEY CHECK(id ~ '^[a-z0-9_-]{1,128}$' AND id <> 'signup'),
  name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
  days integer NOT NULL CHECK(days BETWEEN 1 AND 730),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK(ends_at > starts_at),
  audience text NOT NULL CHECK(audience IN ('all','legacy','new')),
  state text NOT NULL CHECK(state IN ('published','paused','closed')),
  admin_id text NOT NULL
);
CREATE TABLE IF NOT EXISTS ss_pro_trials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id text NOT NULL,
  source text NOT NULL,
  started_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK(ends_at >= started_at),
  checkout_id text UNIQUE,
  customer_id text,
  plan text CHECK(plan IN ('monthly','annual')),
  price_id text,
  amount_cents integer,
  subscription_id text UNIQUE,
  confirmed_at timestamptz,
  consent_at timestamptz,
  live boolean,
  revoked_at timestamptz,
  revoked_by text,
  UNIQUE(account_id,source)
);
CREATE UNIQUE INDEX IF NOT EXISTS ss_pending_subscription ON ss_pro_trials(account_id)
  WHERE checkout_id IS NOT NULL AND subscription_id IS NULL;
CREATE TABLE IF NOT EXISTS ss_trial_identities (
  identity_hash text NOT NULL,
  source text NOT NULL,
  trial_id uuid NOT NULL REFERENCES ss_pro_trials,
  PRIMARY KEY(identity_hash,source)
);
CREATE TABLE IF NOT EXISTS ss_campaign_audit (
  campaign_id text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  details jsonb NOT NULL
);
CREATE OR REPLACE FUNCTION ss_campaign_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT EXISTS(SELECT FROM ss_admins WHERE account_id=NEW.admin_id) OR
    (TG_OP='UPDATE' AND (OLD.state='closed' OR OLD.days<>NEW.days OR OLD.id<>NEW.id)) THEN
    RAISE EXCEPTION 'invalid campaign change';
  END IF;
  INSERT INTO ss_campaign_audit VALUES(NEW.id,clock_timestamp(),to_jsonb(NEW));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ss_campaign_change ON ss_pro_campaigns;
CREATE TRIGGER ss_campaign_change BEFORE INSERT OR UPDATE ON ss_pro_campaigns
FOR EACH ROW EXECUTE FUNCTION ss_campaign_change();

CREATE OR REPLACE FUNCTION ss_other_pro(a text, t timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS(SELECT FROM ss_affiliates WHERE account_id=a AND pro_until>t)
    OR EXISTS(SELECT FROM ss_grants WHERE account_id=a AND revoked_at IS NULL AND (ends_at IS NULL OR ends_at>t))
    OR EXISTS(SELECT FROM ss_agency_identities i JOIN ss_agency_members m ON m.email=i.email
      JOIN ss_agencies g ON g.id=m.agency_id WHERE i.account_id=a AND g.enabled AND g.pro_enabled
      AND (g.pro_days=0 OR m.joined_at+g.pro_days*interval '1 day'>t))
$$;

CREATE OR REPLACE FUNCTION ss_activate_trials(accounts text[], paid text[]) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t timestamptz;
BEGIN
  INSERT INTO ss_trial_release DEFAULT VALUES ON CONFLICT DO NOTHING RETURNING activated_at INTO t;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO ss_trial_legacy SELECT DISTINCT a FROM unnest(accounts) a
    WHERE NOT (a=ANY(paid)) AND NOT ss_other_pro(a,t)
    AND NOT EXISTS(SELECT FROM ss_pro_trials WHERE account_id=a AND revoked_at IS NULL AND ends_at>t);
END $$;

CREATE OR REPLACE FUNCTION ss_trial_state(a text, issuer text, subject_hash text, mode text,
  paid boolean, campaign text DEFAULT NULL, sid uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp SET timezone='UTC' AS $$
DECLARE
  release ss_trial_release;
  u record;
  ids text[];
  verified boolean;
  legacy boolean;
  eligible boolean;
  active ss_pro_trials;
  offer ss_pro_campaigns;
  t timestamptz;
  src text;
  amount integer;
  blocked boolean;
  result jsonb;
  result_id uuid;
BEGIN
  SELECT * INTO release FROM ss_trial_release FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status',CASE WHEN mode IN ('subscribe','preview') THEN 403 ELSE 200 END); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(a,0));
  SELECT x.id,x."createdAt" created,x."emailVerified" confirmed,x.email,to_jsonb(x) data INTO u
    FROM neon_auth."user" x
    WHERE encode(sha256(convert_to('['||to_json(issuer)::text||',"'||x.id::text||'"]','UTF8')),'hex')=subject_hash
    FOR SHARE;
  IF NOT FOUND OR coalesce((u.data->>'banned')::boolean,false) OR u.data->>'deletedAt' IS NOT NULL
    OR (sid IS NOT NULL AND NOT EXISTS(SELECT FROM ss_device_sessions WHERE id=sid AND account_id=a AND expires_at>clock_timestamp() FOR SHARE))
    THEN RETURN '{"status":401}'; END IF;
  SELECT array_agg(DISTINCT encode(sha256(convert_to('google:'||p."accountId",'UTF8')),'hex')) INTO ids
    FROM neon_auth.account p WHERE p."userId"=u.id AND p."providerId"='google' AND length(trim(p."accountId"))>0;
  verified := ids IS NOT NULL AND coalesce(length(u.email)>0,false) AND
    (coalesce(u.confirmed,false) OR EXISTS(SELECT FROM ss_trial_verified WHERE account_id=a
      AND email_hash=encode(sha256(convert_to(u.email,'UTF8')),'hex')));
  IF verified AND cardinality(ids)>1 THEN
    INSERT INTO ss_trial_identities(identity_hash,source,trial_id)
      SELECT i,g.source,g.id FROM ss_pro_trials g CROSS JOIN unnest(ids) i
      WHERE g.account_id=a AND NOT EXISTS(SELECT FROM ss_trial_identities h WHERE h.identity_hash=i AND h.source=g.source)
      ORDER BY i,g.source ON CONFLICT DO NOTHING;
  END IF;
  legacy := u.created<release.activated_at;
  eligible := verified AND release.enabled AND (NOT legacy OR EXISTS(SELECT FROM ss_trial_legacy WHERE account_id=a))
    AND NOT EXISTS(SELECT FROM ss_pro_trials WHERE account_id=a AND source='signup')
    AND NOT EXISTS(SELECT FROM ss_trial_identities WHERE identity_hash=ANY(ids) AND source='signup');
  IF mode IN ('subscribe','preview') THEN
    SELECT * INTO offer FROM ss_pro_campaigns WHERE id=campaign FOR SHARE;
  END IF;
  IF mode IN ('subscribe','desktop','web') THEN PERFORM pg_advisory_xact_lock(1952800,3); END IF;
  t := clock_timestamp();
  SELECT * INTO active FROM ss_pro_trials WHERE account_id=a AND revoked_at IS NULL AND ends_at>t;
  blocked := paid OR ss_other_pro(a,t) OR EXISTS(SELECT FROM ss_pro_trials WHERE account_id=a AND checkout_id IS NOT NULL AND subscription_id IS NULL);
  IF mode IN ('subscribe','preview') THEN
    IF NOT verified OR NOT release.enabled THEN RETURN '{"status":403}'; END IF;
    IF offer.id IS NULL OR offer.state='closed' OR offer.ends_at<=t THEN RETURN '{"status":410}'; END IF;
    IF offer.state<>'published' OR offer.starts_at>t OR offer.audience NOT IN ('all',CASE WHEN legacy THEN 'legacy' ELSE 'new' END)
      THEN RETURN '{"status":403}'; END IF;
    IF blocked OR active.id IS NOT NULL OR EXISTS(SELECT FROM ss_pro_trials WHERE account_id=a AND source=campaign)
      OR EXISTS(SELECT FROM ss_trial_identities WHERE identity_hash=ANY(ids) AND source=campaign)
      THEN RETURN '{"status":409}'; END IF;
    IF mode='preview' THEN RETURN jsonb_build_object('status',200,'offer',jsonb_build_object('id',offer.id,'name',offer.name,'days',offer.days,'endMs',floor(extract(epoch FROM offer.ends_at)*1000))); END IF;
    src := campaign;
    amount := 0;
  ELSIF eligible AND (mode='desktop' OR (mode='web' AND (NOT legacy OR blocked OR active.id IS NOT NULL))) THEN
    src := 'signup';
    amount := CASE WHEN blocked OR active.id IS NOT NULL THEN 0 ELSE 3 END;
  END IF;
  IF src IS NOT NULL THEN
    BEGIN
      INSERT INTO ss_pro_trials(account_id,source,started_at,ends_at) VALUES(a,src,t,t+amount*interval '24 hours')
        RETURNING id INTO result_id;
      INSERT INTO ss_trial_identities SELECT i,src,result_id FROM unnest(ids) i ORDER BY i;
    EXCEPTION WHEN unique_violation THEN
      IF mode='subscribe' THEN RETURN '{"status":409}'; END IF;
    END;
    IF mode='subscribe' THEN RETURN jsonb_build_object('status',200,'order',result_id,'days',offer.days); END IF;
    eligible := false;
    SELECT * INTO active FROM ss_pro_trials WHERE account_id=a AND revoked_at IS NULL AND ends_at>t;
  END IF;
  result := jsonb_build_object('status',200,'verified',verified,'pending',eligible,'legacy',legacy,'enabled',release.enabled);
  IF active.id IS NOT NULL THEN
    RETURN result || jsonb_build_object('trial',jsonb_build_object('source',active.source,
      'name',coalesce((SELECT name FROM ss_pro_campaigns WHERE id=active.source),'Cadastro'),
      'endMs',floor(extract(epoch FROM active.ends_at)*1000)));
  END IF;
  IF verified AND release.enabled AND NOT blocked THEN
    SELECT * INTO offer FROM ss_pro_campaigns c WHERE state='published' AND starts_at<=t AND ends_at>t
      AND audience IN ('all',CASE WHEN legacy THEN 'legacy' ELSE 'new' END)
      AND NOT EXISTS(SELECT FROM ss_pro_trials WHERE account_id=a AND source=c.id)
      AND NOT EXISTS(SELECT FROM ss_trial_identities WHERE identity_hash=ANY(ids) AND source=c.id)
      ORDER BY ends_at,id COLLATE "C" LIMIT 1;
    IF FOUND THEN RETURN result || jsonb_build_object('offer',jsonb_build_object('id',offer.id,'days',offer.days,
      'name',offer.name,'endMs',floor(extract(epoch FROM offer.ends_at)*1000))); END IF;
  END IF;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION ss_trial_state(text,text,text,text,boolean,text,uuid),ss_activate_trials(text[],text[]),ss_other_pro(text,timestamptz) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT EXECUTE ON FUNCTION ss_trial_state(text,text,text,text,boolean,text,uuid) TO streamer_accounts_runtime;
    GRANT SELECT,INSERT,UPDATE ON ss_trial_verified TO streamer_accounts_runtime;
    GRANT SELECT,INSERT,UPDATE ON ss_pro_campaigns TO streamer_accounts_runtime;
    GRANT SELECT,UPDATE(revoked_at,revoked_by,checkout_id,customer_id,plan,price_id,amount_cents,live,consent_at,subscription_id,started_at,ends_at,confirmed_at) ON ss_pro_trials TO streamer_accounts_runtime;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION ss_release_order(o uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  PERFORM FROM ss_pro_trials WHERE id=o AND checkout_id IS NOT NULL AND subscription_id IS NULL FOR UPDATE;
  IF FOUND THEN
    DELETE FROM ss_trial_identities WHERE trial_id=o;
    DELETE FROM ss_pro_trials WHERE id=o;
  END IF;
END $$;
REVOKE ALL ON FUNCTION ss_release_order(uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
    GRANT EXECUTE ON FUNCTION ss_release_order(uuid) TO streamer_accounts_runtime;
  END IF;
END $$;
