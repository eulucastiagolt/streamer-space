import type { APIRoute } from 'astro';
import { rememberReferral, captureReferral } from '../../lib/referrals';
import { currentWebAccount } from '../../lib/streamer-web-login';

export const prerender = false;
export const GET: APIRoute = async ({ params, cookies, session, url, request }) => {
  const code = params.code?.toUpperCase() ?? '';
  const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
  if (!await rememberReferral(cookies, url, code))
    return new Response('Código de indicação inválido.', { status: 404, headers });
  const account = await currentWebAccount(session).catch(() => null);
  if (account) await captureReferral(cookies, account.id);
  if (request.headers.get('X-Referral-Capture') === '1') return new Response(null, { status: 204, headers });
  const query = new URLSearchParams();
  for (const [key, value] of url.searchParams) if (key.startsWith('utm_')) query.append(key, value);
  return new Response(null, { status: 302, headers: { ...headers, Location: '/conta/faturamento/' + (query.size ? '?' + query : '') } });
};
