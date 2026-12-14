import { agencyEmailContent, renderEmail } from './email-content.ts';
import { publishedEmail } from './email-studio.ts';
import { sendResendMail } from './resend-mail.ts';

export async function sendAgencyInvite(email: string, link: string, idempotencyKey: string) {
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) return 'not-configured';
  const content = await publishedEmail('agency.invited').catch(() => {
    console.warn('[email] Falha ao ler o template de convite. Usando o padrão.');
    return undefined;
  });
  return sendResendMail(email, renderEmail(content ?? agencyEmailContent, link, { agencyEmail: email }), idempotencyKey);
}
