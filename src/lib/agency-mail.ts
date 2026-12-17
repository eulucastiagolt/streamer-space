import { publishedEmail } from './email-studio.ts';
import { sendResendMail } from './resend-mail.ts';

export async function sendAgencyInvite(email: string, link: string, idempotencyKey: string) {
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) return 'not-configured';
  const content = await publishedEmail('agency.invited').catch(() => {
    console.warn('[email] Falha ao ler o template de convite. Usando o padrão.');
    return undefined;
  });
  try {
    const { agencyEmailContent, renderEmail } = await import('./email-content.ts');
    return await sendResendMail(email, renderEmail(content ?? agencyEmailContent, link, { agencyEmail: email }), idempotencyKey);
  } catch {
    console.warn('[email] Falha ao preparar convite de agência.');
    return 'failed';
  }
}
