export async function sendAgencyInvite(email: string, link: string, idempotencyKey: string) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!key || !from) return 'not-configured';
  try {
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
        text: `Olá! Seu login no painel de agências é ${email}.\n\nUse o link abaixo para ativar o painel com a conta Google desse e-mail. Ele expira em 48 horas e só pode ser usado uma vez.\n\n${link}\n\nEquipe Streamer Space`,
      }),
    });
    return response.ok && (await response.json()).id ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
