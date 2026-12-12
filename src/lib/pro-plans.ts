export const proPlans = {
  monthly: { name: 'Pro mensal', price: 2990, cycle: 'MONTHLY' },
  annual: { name: 'Pro anual', price: 29900, cycle: 'ANNUALLY' },
} as const;

export type ProPlan = keyof typeof proPlans;
