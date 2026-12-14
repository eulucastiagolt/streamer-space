const colors = {
  background: '#101013',
  surface: '#18181d',
  panel: '#1d1d23',
  line: '#2e2e37',
  text: '#f8f7fa',
  muted: '#bab8c2',
  accent: '#ff843c',
  violet: '#b698ff',
};

const htmlEntities: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => htmlEntities[character]);
}

type ActionEmail = {
  title: string;
  preview: string;
  message: string;
  account?: { label: string; email: string };
  action: { label: string; url: string };
  note: string;
  unsubscribe?: string;
};

export function renderActionEmail({ title, preview, message, account, action, note, unsubscribe }: ActionEmail) {
  return {
    text: [title, message, account && `${account.label}\n${account.email}`, `${action.label}\n${action.url}`, note,
      'Equipe Streamer Space', unsubscribe && 'Cancelar recebimento\n' + unsubscribe].filter(Boolean).join('\n\n'),
    html: `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>@media (max-width: 480px) { .email-outer { padding: 24px 12px !important; } .email-inner { padding: 24px !important; } }</style>
</head>
<body style="margin:0;padding:0;background-color:${colors.background};color:${colors.text};font-family:Inter,Arial,sans-serif;">
  <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(preview)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="${colors.background}">
    <tr><td class="email-outer" align="center" style="padding:40px 16px;">
      <!--[if mso]><table role="presentation" width="560" align="center" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;">
        <tr><td class="email-inner" bgcolor="${colors.surface}" style="padding:32px;border:1px solid ${colors.line};border-top:4px solid ${colors.accent};border-radius:16px;">
          <p style="margin:0 0 24px;color:${colors.accent};font-size:16px;font-weight:700;line-height:24px;">Streamer Space</p>
          <h1 style="margin:0 0 12px;color:${colors.text};font-family:Poppins,Inter,Arial,sans-serif;font-size:28px;line-height:34px;">${escapeHtml(title)}</h1>
          <p style="margin:0;color:${colors.muted};font-size:16px;line-height:24px;">${escapeHtml(message).replace(/\n/g, '<br>')}</p>
          ${account ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;margin-top:24px;">
            <tr><td bgcolor="${colors.panel}" style="padding:12px 16px;border:1px solid ${colors.line};border-radius:9px;">
              <p style="margin:0 0 4px;color:${colors.violet};font-size:13px;font-weight:700;line-height:18px;">${escapeHtml(account.label)}</p>
              <p style="margin:0;color:${colors.text};font-size:15px;line-height:22px;word-wrap:break-word;overflow-wrap:anywhere;">${escapeHtml(account.email)}</p>
            </td></tr>
          </table>` : ''}
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0 0;">
            <tr><td align="center" bgcolor="${colors.accent}" style="border-radius:999px;">
              <a href="${escapeHtml(action.url)}" style="display:inline-block;border:solid ${colors.accent};border-width:12px 20px;border-radius:999px;color:${colors.background};font-size:16px;font-weight:700;line-height:22px;text-decoration:none;">${escapeHtml(action.label)}</a>
            </td></tr>
          </table>
          <p style="margin:16px 0 0;color:${colors.muted};font-size:14px;line-height:21px;">${escapeHtml(note)}</p>
        </td></tr>
        <tr><td align="center" style="padding:16px 0 0;color:${colors.muted};font-size:13px;line-height:20px;">Equipe Streamer Space
          ${unsubscribe ? `<br><a href="${escapeHtml(unsubscribe)}" style="color:${colors.muted};text-decoration:underline;">Cancelar recebimento</a>` : ''}
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`,
  };
}
