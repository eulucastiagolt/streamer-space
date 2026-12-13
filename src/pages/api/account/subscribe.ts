import type { APIRoute } from 'astro';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { billing, sellingPro } from '../../../lib/billing';

export const prerender = false;

export const POST: APIRoute = async context => {
  const { url, session, request, redirect } = context;
  const json = request.headers.get('accept') === 'application/json';
  const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', Vary: 'Accept' };
  const fail = (status: number, error: string) => json
    ? Response.json({ error }, { status, headers })
    : new Response(null, { status, headers });
  if (!sellingPro(url, import.meta.env.DEV)) return fail(404, 'unavailable');
  if (!sameWebOrigin(context)) return fail(403, 'forbidden');
  const plan = (await request.formData().catch(() => null))?.get('plan');
  if (plan !== 'monthly' && plan !== 'annual') return fail(400, 'invalid_plan');
  const back = '/conta/faturamento/';
  try {
    const account = await currentWebAccount(session);
    if (!account) return json ? fail(401, 'authentication_required') : redirect(back, 303);
    const location = await billing(url, import.meta.env.DEV, account.id).checkout(plan);
    return json ? Response.json({ location }, { headers })
      : new Response(null, { status: 303, headers: { ...headers, Location: location } });
  } catch {
    return json ? fail(503, 'checkout_unavailable') : redirect(back + '?erro=checkout', 303);
  }
};
