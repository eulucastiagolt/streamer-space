import { renderActionEmail } from './transactional-email.ts';

export async function sendAgencyInvite(email: string, link: string, idempotencyKey: string) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!key || !from) return 'not-configured';
  try {
    const content = renderActionEmail({
      title: 'Ative o painel da sua agência',
      preview: 'Use sua conta Google para acessar o painel da agência no Streamer Space.',
      message: 'Você recebeu um convite para administrar sua agência no Streamer Space. Para ativar o acesso, entre com a conta Google vinculada ao e-mail abaixo.',
      account: { label: 'Conta Google do convite', email },
      action: { label: 'Ativar painel da agência', url: link },
      note: 'O convite expira em 48 horas e só pode ser usado uma vez. Se você não esperava este convite, pode ignorar este e-mail.',
    });
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        from, to: [email], subject: 'Ative o painel da sua agência no Streamer Space',
        ...content,
      }),
    });
    return response.ok && (await response.json()).id ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
