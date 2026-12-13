export const proPlans = {
  monthly: { name: 'Pro mensal', price: 2990, interval: 'month' },
  annual: { name: 'Pro anual', price: 29900, interval: 'year' },
} as const;

export type ProPlan = keyof typeof proPlans;

export const checkoutOrigin = 'https://checkout.stripe.com';
