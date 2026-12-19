import type { APIRoute } from 'astro';
import { formSessionError } from '../../../lib/form-response';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { billing, sellingPro, InvalidReferral } from '../../../lib/billing';
import { checkoutEmailEnabled, recordCheckoutLead } from '../../../lib/checkout-email';
import { promotionCode } from '../../../lib/promotion-code';
import { InvalidPromotion } from '../../../lib/stripe-promotions';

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
  const data = await request.formData().catch(() => null);
  const plan = data?.get('plan');
  if (plan !== 'monthly' && plan !== 'annual') return fail(400, 'invalid_plan');
  const back = '/conta/faturamento/';
  try {
    const account = await currentWebAccount(session);
    const authError = formSessionError(request, account);
    if (authError) return authError;
    if (!account) return json ? fail(401, 'authentication_required') : redirect(back, 303);
    const rawReferral = data?.get('referral');
    const code = typeof rawReferral === 'string' ? rawReferral.trim().toUpperCase() || undefined : undefined;
    if ((rawReferral != null && typeof rawReferral !== 'string') || (code && !account.emailVerified)) throw new InvalidReferral();
    const rawCoupon = data?.get('coupon');
    const coupon = promotionCode(rawCoupon);
    if (rawCoupon != null && (typeof rawCoupon !== 'string' || (rawCoupon.trim() && !coupon))) throw new InvalidPromotion();
    const { url: location, id } = await billing(url, import.meta.env.DEV, account.id).checkoutDetails(
      plan, code, coupon);
    if (checkoutEmailEnabled() && data?.get('recovery') === 'yes' && account.emailVerified && account.email && id) {
      await recordCheckoutLead({ id: account.id, email: account.email }, plan, id, !import.meta.env.DEV).catch(() => {
        console.warn('[email] Não foi possível registrar a autorização de lembrete.');
      });
    }
    return json ? Response.json({ location }, { headers })
      : new Response(null, { status: 303, headers: { ...headers, Location: location } });
  } catch (error) {
    if (error instanceof InvalidPromotion) return json ? fail(422, 'invalid_coupon') : redirect(back + '?erro=cupom', 303);
    if (error instanceof InvalidReferral) return json ? fail(422, 'invalid_referral') : redirect(back + '?erro=indicacao', 303);
    return json ? fail(503, 'checkout_unavailable') : redirect(back + '?erro=checkout', 303);
  }
};
