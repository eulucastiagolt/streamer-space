import type { AstroGlobal } from 'astro';
import { sellingPro, stripeBilling } from './billing';
import { legacyPromotionCookie, promotionBillingPath, promotionCode, promotionCookie, promotionParam, rememberPromotion } from './promotion-code';
import { promotionDiscount } from './stripe-promotions';

export async function loadSubscriptionOffer(context: Pick<AstroGlobal, 'cookies' | 'url' | 'response'>, dev: boolean) {
  const { cookies, url, response } = context;
  response.headers.append('Vary', 'Cookie');
  const fromLink = promotionParam(url);
  const saved = promotionCode(cookies.get(promotionCookie)?.value);
  const legacy = promotionCode(cookies.get(legacyPromotionCookie)?.value);
  const code = fromLink ?? saved ?? legacy;
  if (!code) return {};

  response.headers.set('Cache-Control', 'private, no-store');
  if (fromLink || (!saved && legacy)) rememberPromotion(cookies, url, code);
  if (legacy) cookies.delete(legacyPromotionCookie, { path: promotionBillingPath });
  const discount = sellingPro(url, dev)
    ? await promotionDiscount(stripeBilling(url, dev), code).catch(() => undefined) : undefined;
  return { code, discount };
}
