DO $migration$
BEGIN
  IF to_regclass('neon_auth."user"') IS NOT NULL THEN
    -- Supersedes 026. PostgreSQL cannot change a TABLE return type in place.
    DROP FUNCTION IF EXISTS public.ss_desktop_profile(text,text);
    CREATE FUNCTION public.ss_desktop_profile(issuer text, identity_hash text)
    RETURNS TABLE(subject uuid, email text, created_at timestamptz, photo text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
    AS $query$
      SELECT u.id, u.email::text, u."createdAt", u.image::text
      FROM neon_auth."user" u
      WHERE encode(sha256(convert_to('[' || to_json(issuer)::text || ',"' || u.id::text || '"]','UTF8')), 'hex') = identity_hash
      LIMIT 1
    $query$;
    REVOKE ALL ON FUNCTION public.ss_desktop_profile(text,text) FROM PUBLIC;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='streamer_accounts_runtime') THEN
      GRANT EXECUTE ON FUNCTION public.ss_desktop_profile(text,text) TO streamer_accounts_runtime;
    END IF;
  END IF;
END
$migration$;
