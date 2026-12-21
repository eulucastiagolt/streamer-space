import { saveLive } from '../../../lib/save-live';
import type { APIRoute } from 'astro';
import { deviceAttemptAllowed } from '../../../lib/device-sessions';
import { protectedForm } from '../../../lib/privacy';
import { formError, formRedirect, formSessionError, sessionForm } from '../../../lib/form-response';
import { saveDisplayName } from '../../../lib/streamer-profile';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';

export const prerender = false;

const headers = {
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

export const POST: APIRoute = async context => {
  if (!sameWebOrigin(context)) return new Response(null, { status: 403, headers });
  const action = context.url.searchParams.get('acao');
  const back = (result: string, message?: string) => formRedirect(context, '/conta/perfil/?resultado=' + result, message);
  try {
    const account = await currentWebAccount(context.session);
    const authError = formSessionError(context.request, account);
    if (authError) return authError;
    if (!account) return new Response(null, { status: 303, headers: { ...headers, Location: '/conta/perfil/' } });
    if (action !== 'nome' && action !== 'tiktok') return new Response(null, { status: 400, headers });
    const form = await protectedForm(context, 'profile-edit-' + account.id);
    if (!form) return sessionForm(context.request) ? formError(419) : new Response(null, { status: 403, headers });
    if (!await deviceAttemptAllowed('profile-edit:' + account.id, 8)) {
      return new Response(null, { status: 429, headers: { ...headers, 'Retry-After': '60' } });
    }
    if (action === 'tiktok') {
      const revision = form.get('revision');
      const { status } = await saveLive(account.id, context.url, form.get('username'),
        typeof revision === 'string' && /^\d+$/.test(revision) ? Number(revision) : null, form.get('confirmEarningsReset') === 'true');
      return back(status === 200 ? 'tiktok-salvo' : 'tiktok-' + status);
    }
    const value = form?.get('nome');
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || Array.from(name).length > 100 || /[\p{Cc}\p{Cf}]/u.test(name)) return back('nome-invalido', 'Informe um nome válido de até 100 caracteres.');
    await saveDisplayName(account.id, name);
    return back('perfil-salvo');
  } catch {
    return back('indisponivel', 'Não foi possível salvar o perfil. Tente novamente.');
  }
};
