import { validIdeaUrl } from './feedback';
import { deviceDb } from './device-sessions';

export async function saveDesktopFeedback(id: string, account: string | undefined, subject: string,
  contact: { address: string; notice: string } | null, voiceNotice: string | null) {
  const sql = deviceDb();
  const queries = [
    ...(account ? [sql`INSERT INTO ss_desktop_feedback
      (id, account_id, subject, contact_email, email_notice_version, email_consented_at)
      VALUES (${id}, ${account}, ${subject}, ${contact?.address ?? null}, ${contact?.notice ?? null},
        CASE WHEN ${contact !== null} THEN now() END)`] : []),
    ...(voiceNotice ? [sql`INSERT INTO ss_desktop_feedback_voice_consents
      (report_id, notice_version) VALUES (${id}, ${voiceNotice})`] : []),
  ];
  if (queries.length > 1) await sql.transaction(queries);
  else await queries[0];
}

export async function saveIdeaUrl(id: string, account: string, url: string) {
  await deviceDb()`UPDATE ss_desktop_feedback SET idea_url=${url} WHERE id=${id} AND account_id=${account}`;
}

export async function desktopFeedbackHistory(account: string, limit: number) {
  const reports = await deviceDb()`SELECT subject, status, reply, idea_url FROM ss_desktop_feedback
    WHERE account_id=${account} ORDER BY created_at DESC, id DESC LIMIT ${limit}`;
  return reports.map(({ subject, status, reply, idea_url }) => ({
    subject, status, ...(validIdeaUrl(idea_url) ? { ideaUrl: idea_url } : {}), ...(reply === null ? {} : { reply }),
  }));
}
