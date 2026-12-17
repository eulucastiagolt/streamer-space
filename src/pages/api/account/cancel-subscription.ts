import type { APIRoute } from 'astro';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { billing, billingAvailable } from '../../../lib/billing';

export const prerender = false;

export const POST: APIRoute = async context => {
  const { url, session, request, redirect } = context;
  if (!billingAvailable(url, import.meta.env.DEV)) return new Response(null, { status: 404 });
  if (!sameWebOrigin(context)) return new Response(null, { status: 403 });
  const data = await request.formData().catch(() => null);
  const plan = data?.get('plan');
  const id = data?.get('subscription');
  if ((plan !== 'monthly' && plan !== 'annual') || typeof id !== 'string' || !id ||
      data?.get('confirm') !== 'yes') return new Response(null, { status: 400 });
  const back = '/conta/faturamento/';
  try {
    const account = await currentWebAccount(session);
    if (!account) return redirect(back, 303);
    await billing(url, import.meta.env.DEV, account.id).cancel(plan, id);
    return redirect(back + '?resultado=cancelada', 303);
  } catch {
    return redirect(back + '?erro=cancelamento', 303);
  }
};
