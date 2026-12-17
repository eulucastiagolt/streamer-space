import { deviceDb } from './device-sessions';

export async function saveDesktopFeedback(id: string, account: string, subject: string) {
  await deviceDb()`INSERT INTO ss_desktop_feedback (id, account_id, subject) VALUES (${id}, ${account}, ${subject})`;
}

export async function desktopFeedbackHistory(account: string, limit: number) {
  const reports = await deviceDb()`SELECT subject, status, reply FROM ss_desktop_feedback
    WHERE account_id=${account} ORDER BY created_at DESC, id DESC LIMIT ${limit}`;
  return reports.map(({ subject, status, reply }) => ({
    subject, status, ...(reply === null ? {} : { reply }),
  }));
}
