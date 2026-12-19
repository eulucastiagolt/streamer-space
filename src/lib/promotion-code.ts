import type { AstroCookies } from 'astro';

export const promotionCookie = 'ss_subscription_offer';
export const legacyPromotionCookie = 'ss_subscription_coupon';
export const promotionBillingPath = '/conta/faturamento/';

export function promotionCode(value: unknown) {
  if (typeof value !== 'string') return;
  const code = value.trim().toUpperCase();
  if (/^[A-Z0-9]{3,40}$/.test(code)) return code;
}

export function promotionParam(url: URL) {
  const values = url.searchParams.getAll('cupom');
  if (values.length === 1) return promotionCode(values[0]);
}

export function promotionLink(origin: string, code: string) {
  const link = new URL('/', origin);
  link.searchParams.set('cupom', code);
  return link.href;
}

export function rememberPromotion(cookies: AstroCookies, url: URL, code: string) {
  cookies.set(promotionCookie, code, {
    path: '/', httpOnly: true, sameSite: 'lax',
    secure: url.protocol === 'https:', maxAge: 86400,
  });
}
