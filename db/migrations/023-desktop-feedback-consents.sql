DO $migration$
BEGIN
  ALTER TABLE ss_desktop_feedback
    ADD COLUMN IF NOT EXISTS contact_email varchar(254),
    ADD COLUMN IF NOT EXISTS email_notice_version varchar(40),
    ADD COLUMN IF NOT EXISTS email_consented_at timestamptz;

  IF NOT EXISTS (
    SELECT FROM pg_constraint WHERE conrelid = 'ss_desktop_feedback'::regclass
      AND conname = 'ss_desktop_feedback_email_consent_check'
  ) THEN
    ALTER TABLE ss_desktop_feedback ADD CONSTRAINT ss_desktop_feedback_email_consent_check
      CHECK ((contact_email IS NULL) = (email_consented_at IS NULL)
        AND (contact_email IS NULL) = (email_notice_version IS NULL));
  END IF;

  CREATE TABLE IF NOT EXISTS ss_desktop_feedback_voice_consents (
    report_id uuid PRIMARY KEY,
    notice_version varchar(40) NOT NULL,
    consented_at timestamptz NOT NULL DEFAULT now()
  );

  REVOKE ALL ON ss_desktop_feedback_voice_consents FROM PUBLIC;

  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'streamer_accounts_runtime') THEN
    REVOKE SELECT ON ss_desktop_feedback FROM streamer_accounts_runtime;
    GRANT SELECT (id, account_id, subject, status, reply, created_at)
      ON ss_desktop_feedback TO streamer_accounts_runtime;
    GRANT INSERT ON ss_desktop_feedback_voice_consents TO streamer_accounts_runtime;
  END IF;
END
$migration$;
