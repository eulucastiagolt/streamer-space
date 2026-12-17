import type { APIRoute } from 'astro';
import { accountExport } from '../../../lib/account-export';
import { desktopNotFound, desktopOrigin } from '../../../lib/desktop-origin';
import { deviceAttemptAllowed } from '../../../lib/device-sessions';
import { consumeExportGrant, privacyHeaders, protectedForm } from '../../../lib/privacy';
import { recentLogin } from '../../../lib/recent-login';
import { currentWebAccount } from '../../../lib/streamer-web-login';

export const prerender = false;

export const POST: APIRoute = async context => {
  if (!desktopOrigin(context.url)) return desktopNotFound();
  const headers = new Headers();
  privacyHeaders(headers);
  const error = (status: number, message: string) => new Response(message, {
    status, headers: { ...Object.fromEntries(headers), 'Content-Type': 'text/plain; charset=utf-8' },
  });
  try {
    const account = await currentWebAccount(context.session);
    if (!account || !recentLogin(account)) return error(403, 'Confirme o acesso em Minha conta e prepare outra exportação.');
    const form = await protectedForm(context, 'privacy-export-' + account.id);
    if (!form) return error(403, 'Confirmação expirada. Prepare outra exportação.');
    if (!await deviceAttemptAllowed('privacy-download:' + account.id, 8)) return error(429, 'Aguarde um minuto e tente novamente.');
    if (!await consumeExportGrant(account.id, form.get('download') ?? '')) return error(410, 'Download expirado ou já utilizado.');
    const data = await accountExport(account, context.url);
    headers.set('Content-Disposition', 'attachment; filename="streamer-space-dados.json"');
    return Response.json(data, { headers });
  } catch {
    return error(503, 'Exportação indisponível. Prepare outra exportação em instantes.');
  }
};
