export const proPlans = {
  monthly: { name: 'Pro mensal', price: 4990, interval: 'month' },
  annual: { name: 'Pro anual', price: 49900, interval: 'year' },
} as const;

export type ProPlan = keyof typeof proPlans;

export const checkoutOrigin = 'https://checkout.stripe.com';
