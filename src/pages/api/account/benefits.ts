import { notifyEmailEvent } from '../../../lib/email-notifications';
import { formError, formRedirect, formSessionError } from '../../../lib/form-response';
import type { APIRoute } from 'astro';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { change, isAdmin, partnerFailure } from '../../../lib/partnerships';
import { adminPath, type AdminSection } from '../../../lib/admin-routes';
import { sellingPro, stripeBilling } from '../../../lib/billing';
import { legacyPromotionCookie, promotionBillingPath, promotionCode, promotionCookie, rememberPromotion } from '../../../lib/promotion-code';
import { promotionDiscount } from '../../../lib/stripe-promotions';
import { validCode } from '../../../lib/referral-link';

export const prerender = false;
export const POST: APIRoute = async context => {
  if (!sameWebOrigin(context)) return new Response(null, { status: 403 });
  const user = await currentWebAccount(context.session).catch(() => undefined);
  if (user === undefined) return formError(503);
  const authError = formSessionError(context.request, user);
  if (authError) return authError;
  if (!user) return formError(401);
  const form = await context.request.formData().catch(() => null);
  if (!form) return new Response(null, { status: 400 });
  const applyCoupon = form.get('action') === 'applyCoupon';
  const referral = applyCoupon ? String(form.get('referral') ?? '').trim().toUpperCase() : '';
  const billingBack = (values: Record<string, string> = {}) => {
    const query = new URLSearchParams(values);
    if (validCode(referral)) query.set('indicacao', referral);
    return promotionBillingPath + (query.size ? '?' + query : '');
  };
  if (applyCoupon) {
    const input = form.get('coupon');
    if (typeof input !== 'string' || input.length > 48) return formRedirect(context, billingBack({ erro: 'cupom' }));
    const code = promotionCode(input);
    if (!input.trim()) {
      context.cookies.delete(promotionCookie, { path: '/' });
      context.cookies.delete(legacyPromotionCookie, { path: promotionBillingPath });
      return formRedirect(context, billingBack());
    }
    const dev = import.meta.env.DEV;
    if (code && sellingPro(context.url, dev)) {
      const discount = await promotionDiscount(stripeBilling(context.url, dev), code).catch(() => undefined);
      if (discount) {
        rememberPromotion(context.cookies, context.url, code);
        return formRedirect(context, billingBack());
      }
    }
    if (!process.env.STREAMER_BENEFITS_DATABASE_URL) return formRedirect(context, billingBack({ erro: 'cupom' }));
    form.set('action', 'redeem');
    form.set('code', input);
  }
  const redeem = form.get('action') === 'redeem';
  if (!redeem && !await isAdmin(user)) return new Response(null, { status: 403 });
  const sections = new Map<string, AdminSection>([
    ['benefit','beneficios'],['partner','parceiros'],['editPartner','parceiros'],['endPartnerProgram','parceiros'],['reactivatePartner','parceiros'],['coupon','cupons'],
    ['invite','convites'],['grant','beneficiarios'],['revoke','beneficiarios'],
    ['editCoupon','cupons'],['deleteCoupon','cupons'],['archiveCoupon','cupons'],
    ['disable', form.get('section') === 'convites' ? 'convites' : 'cupons'],
  ]);
  const section = sections.get(String(form.get('action'))) ?? 'resumo';
  const back = (result: string) => redeem
    ? billingBack({ beneficio: result })
    : adminPath(section, { acao: result });
  try {
    const { secret, id } = await change(user, form);
    if (form.get('action') === 'partner') return formRedirect(context, adminPath('parceiros') + id + '/editar/?acao=ok');
    if (redeem) await notifyEmailEvent(context.url, 'benefit.redeemed', user, id);
    if (secret) context.session!.set('partnerInvite', { owner: user.id, secret }, { ttl: 300 });
    return formRedirect(context, back('ok'));
  } catch (error) {
    const action = form.get('action');
    const message = 'Não foi possível concluir. Confira os dados e tente novamente.';
    if (action === 'partner' || action === 'editPartner') {
      const requestId = crypto.randomUUID();
      const failure = partnerFailure(error);
      console.error('[parceiros]', { requestId, action, ...failure });
      const response = formError(failure.status, message);
      response.headers.set('X-Request-ID', requestId);
      return response;
    }
    return formRedirect(context, back('erro'), message);
  }
};
