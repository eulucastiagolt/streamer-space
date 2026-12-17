import { createHash } from 'node:crypto';
import { desktopOrigin, siteOrigin } from './desktop-origin';
import { emailEvents, type EmailNotificationEvent } from './email-events';
import { publishedEmail } from './email-studio';
import { sendResendMail } from './resend-mail';

type Recipient = { email?: string; emailVerified: boolean } | null;

export function emailNotificationsAvailable(url: URL) {
  return desktopOrigin(url, false) && !!process.env.RESEND_API_KEY && !!process.env.RESEND_FROM_EMAIL;
}

export async function notifyEmailEvent(url: URL, event: EmailNotificationEvent, account: Recipient, operation: string) {
  if (!emailNotificationsAvailable(url) || !account?.emailVerified || !account.email) return;
  try {
    const content = await publishedEmail(event);
    if (!content) return;
    const { renderEmail } = await import('./email-content');
    const destination = siteOrigin + emailEvents[event].path;
    const key = createHash('sha256').update(operation).digest('hex');
    const result = await sendResendMail(account.email, renderEmail(content, destination), event + '/' + key);
    if (result !== 'sent') console.warn('Falha no envio de notificação', event, result);
  } catch {
    console.warn('Falha ao preparar notificação', event);
  }
}
