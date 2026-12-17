BEGIN;

LOCK TABLE ss_privacy_requests, ss_privacy_downloads IN ACCESS EXCLUSIVE MODE;

DO $migration$
BEGIN
  IF EXISTS (SELECT FROM ss_privacy_requests) THEN
    RAISE EXCEPTION 'Preserve as solicitações de privacidade ao reverter a aplicação.';
  END IF;
  IF EXISTS (SELECT FROM ss_privacy_downloads WHERE expires_at > now()) THEN
    RAISE EXCEPTION 'Aguarde a expiração das autorizações de download.';
  END IF;
END
$migration$;

DROP TABLE ss_privacy_downloads, ss_privacy_requests;

COMMIT;
