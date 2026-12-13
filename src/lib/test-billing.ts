import { createHash } from 'node:crypto';
import { proPlans, type ProPlan } from './pro-plans.ts';

export function localBilling(url: URL, dev: boolean, env = process.env) {
  return dev && env.STREAMER_BILLING_SANDBOX === 'true' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

export type Checkout = {
  id: string; externalId: string; devMode: boolean; status: string; amount: number;
  items: { id: string; quantity: number }[]; url: string; completionUrl: string;
  card?: { maxInstallments?: number; passFeesToCustomer?: boolean };
};
export type Subscription = { id: string; devMode: boolean; checkoutId: string; status: string; currentPeriodEnd?: string };
export const billingReference = (account: string, plan: ProPlan) => 'ss-' + plan + '-' +
  createHash('sha256').update(account).digest('hex').slice(0, 32);
const pending = new Map<string, Promise<string>>();
const annualCard = { maxInstallments: 12, passFeesToCustomer: false };

export function billing(origin: string, account: string, env = process.env) {
  const key = env.ABACATE_PAY_API_KEY;
  if (!key?.startsWith('abc_dev_') || !localBilling(new URL(origin), true, env)) throw Error('Sandbox indisponível');
  const products = { monthly: env.ABACATE_MONTHLY_ID, annual: env.ABACATE_ANNUAL_ID };
  const back = origin + '/conta/faturamento/';
  const reference = (plan: ProPlan) => billingReference(account, plan);

  async function api<T>(path: string, body?: object): Promise<T> {
    const res = await fetch('https://api.abacatepay.com/v2/subscriptions/' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw Error('Falha na consulta de assinatura');
    const result = await res.json();
    if (result.error || result.data == null) throw Error('Resposta inválida');
    return result.data;
  }

  function matches(c: Checkout, plan: ProPlan, externalId: string) {
    return c.devMode === true && c.externalId === externalId && c.amount === proPlans[plan].price &&
      c.items.length === 1 && c.items[0].id === products[plan] && c.items[0].quantity === 1 &&
      new URL(c.url).origin === 'https://app.abacatepay.com';
  }

  async function inspect(plan: ProPlan) {
    if (!products[plan]?.startsWith('prod_')) throw Error('Produto não configurado');
    const baseId = reference(plan);
    let paid = false;
    let url: string | undefined;
    for (let attempt = 0; ; attempt++) {
      // A AbacatePay devolve o checkout original quando a referência já existe.
      const externalId = attempt === 0 ? baseId : baseId + '-' + attempt;
      const rows = await api<Checkout[]>('checkouts/list?externalId=' + externalId);
      const occupied = rows.filter(c => c.externalId === externalId);
      if (!occupied.length) return { plan, active: undefined, paid, url, externalId };
      for (const c of occupied.filter(c => matches(c, plan, externalId))) {
        if (c.status === 'PAID') {
          paid = true;
          const subs = await api<Subscription[]>('list?checkoutId=' + encodeURIComponent(c.id));
          const active = subs.find(s => s.checkoutId === c.id && s.status === 'ACTIVE');
          if (active) {
            if (active.devMode !== true) throw Error('Assinatura fora do ambiente de teste');
            return { plan, active, url: undefined, paid, externalId };
          }
          if (!subs.some(s => s.checkoutId === c.id && s.status === 'CANCELLED')) throw Error('Aguardando confirmação');
        }
        if (c.status === 'PENDING' && (c.completionUrl === back || c.completionUrl === origin + '/conta/?secao=faturamento') &&
            (plan !== 'annual' || (c.card?.maxInstallments === annualCard.maxInstallments && c.card.passFeesToCustomer === false))) {
          url = c.url;
        }
      }
    }
  }

  async function status() {
    const plans = await Promise.all([inspect('monthly'), inspect('annual')]);
    return { active: plans.find(p => p.active)?.plan, plans };
  }

  async function start(plan: ProPlan) {
    const state = await status();
    if (state.active) return back;
    const { url, externalId } = state.plans.find(p => p.plan === plan)!;
    if (url) return url;
    const checkout = await api<Checkout>('create', {
      externalId, items: [{ id: products[plan], quantity: 1 }],
      methods: ['CARD'], returnUrl: back, completionUrl: back,
      ...(plan === 'annual' ? { card: annualCard } : {}),
    });
    if (!matches(checkout, plan, externalId) || checkout.status !== 'PENDING') throw Error('Checkout inválido');
    return checkout.url;
  }

  function checkout(plan: ProPlan) {
    const id = origin + reference(plan);
    const request = pending.get(id) ?? start(plan).finally(() => pending.delete(id));
    pending.set(id, request);
    return request;
  }
  async function cancel(plan: ProPlan, expectedId: string) {
    // Revalidar a conta e a assinatura evita cancelar uma nova assinatura a partir de uma aba antiga.
    const { active } = await inspect(plan);
    if (!active || active.devMode !== true || !expectedId || active.id !== expectedId) {
      throw Error('Assinatura de teste indisponível');
    }
    const result = await api<Subscription>('cancel', { id: active.id });
    if (result.id !== active.id || result.checkoutId !== active.checkoutId ||
        result.devMode !== true || result.status !== 'CANCELLED') {
      throw Error('Cancelamento não confirmado');
    }
  }
  return { checkout, status, cancel };
}
