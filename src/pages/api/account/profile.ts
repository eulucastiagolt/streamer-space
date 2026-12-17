import type { APIRoute } from 'astro';
import { deviceAttemptAllowed } from '../../../lib/device-sessions';
import { protectedForm } from '../../../lib/privacy';
import { recentLogin } from '../../../lib/recent-login';
import { saveDisplayName } from '../../../lib/streamer-profile';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';

export const prerender = false;

const headers = {
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

function back(section: 'perfil' | 'seguranca', result: string) {
  return new Response(null, { status: 303, headers: { ...headers, Location: `/conta/${section}/?resultado=${result}` } });
}

export const POST: APIRoute = async context => {
  if (!sameWebOrigin(context)) return new Response(null, { status: 403, headers });
  const action = context.url.searchParams.get('acao');
  const section = 'perfil';
  try {
    const account = await currentWebAccount(context.session);
    if (!account) return new Response(null, { status: 303, headers: { ...headers, Location: '/conta/perfil/' } });
    if (action !== 'nome') return new Response(null, { status: 400, headers });
    if (!recentLogin(account)) return back(section, 'confirmar-acesso');
    const form = await protectedForm(context, 'profile-edit-' + account.id);
    if (!form) return new Response(null, { status: 403, headers });
    if (!await deviceAttemptAllowed('profile-edit:' + account.id, 8)) {
      return new Response(null, { status: 429, headers: { ...headers, 'Retry-After': '60' } });
    }
    const value = form?.get('nome');
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || Array.from(name).length > 100 || /[\p{Cc}\p{Cf}]/u.test(name)) return back(section, 'nome-invalido');
    await saveDisplayName(account.id, name);
    return back(section, 'perfil-salvo');
  } catch {
    return back(section, 'indisponivel');
  }
};
