import type { APIRoute } from 'astro';
import { formError, formRedirect, formSessionError, sessionForm } from '../../../lib/form-response';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { notifyEmailEvent } from '../../../lib/email-notifications';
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
    const authError = formSessionError(request, account);
    if (authError) return authError;
    if (!account) return sessionForm(request) ? formError(401) : redirect(back, 303);
    const changed = await billing(url, import.meta.env.DEV, account.id).cancel(plan, id);
    if (changed) await notifyEmailEvent(url, 'subscription.cancellation-confirmed', account, id);
    return formRedirect(context, back + '?resultado=cancelada');
  } catch {
    return formRedirect(context, back + '?erro=cancelamento', 'Não foi possível confirmar o cancelamento. Confira a situação da assinatura antes de tentar novamente.');
  }
};
