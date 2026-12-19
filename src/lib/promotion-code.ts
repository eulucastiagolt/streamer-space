export const promotionCookie = 'ss_subscription_coupon';

export function promotionCode(value: unknown) {
  if (typeof value !== 'string') return;
  const code = value.trim().toUpperCase();
  if (/^[A-Z0-9]{3,40}$/.test(code)) return code;
}
