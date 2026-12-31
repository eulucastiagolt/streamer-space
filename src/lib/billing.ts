import { campaignBilling, lockedAccount } from './trial-orders.ts';
import { linkReferral, prepareReferral, creditReferral } from './referrals.ts';
import { createHash } from 'node:crypto';
import { checkoutOrigin, proPlans, type ProPlan } from './pro-plans.ts';
import { saveStripeCustomer, stripeCustomer } from './stripe-customers.ts';
import { partnerById } from './partner-program.ts';
import { eligiblePromotion, InvalidPromotion } from './stripe-promotions.ts';

export function localBilling(url: URL, dev: boolean, env = process.env) {
  return dev && env.STREAMER_BILLING_SANDBOX === 'true' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function billingConfig(url: URL, dev: boolean, env: NodeJS.ProcessEnv) {
  const live = !dev && url.origin === 'https://streamerspace.com.br' && Boolean(env.STREAMER_ACCOUNTS_DATABASE_URL);
  if (!live && !localBilling(url, dev, env)) return;
  const key = live ? env.STRIPE_LIVE_SECRET_KEY : env.STRIPE_SECRET_KEY;
  const monthly = live ? env.STRIPE_LIVE_MONTHLY_PRICE_ID : env.STRIPE_MONTHLY_PRICE_ID;
  const annual = live ? env.STRIPE_LIVE_ANNUAL_PRICE_ID : env.STRIPE_ANNUAL_PRICE_ID;
  const keyPattern = live ? /^(sk|rk)_live_[a-zA-Z0-9_]+$/ : /^(sk|rk)_test_[a-zA-Z0-9_]+$/;
  if (!key || !keyPattern.test(key) || !monthly || !annual ||
      !monthly.startsWith('price_') || !annual.startsWith('price_') || monthly === annual) return;
  const prefix = live ? 'STRIPE_LIVE_' : 'STRIPE_';
  const legacy = {
    monthly: env[prefix + 'LEGACY_MONTHLY_PRICE_ID'],
    annual: env[prefix + 'LEGACY_ANNUAL_PRICE_ID'],
  };
  return { key, live, prices: { monthly, annual }, legacy };
}

export function billingAvailable(url: URL, dev: boolean, env = process.env) {
  return Boolean(billingConfig(url, dev, env));
}

export function sellingPro(url: URL, dev: boolean, env = process.env) {
  const config = billingConfig(url, dev, env);
  return !!config && (!config.live || env.STREAMER_BILLING_LIVE === 'true');
}

type Price = {
  id: string;
  product: string;
  livemode: boolean;
  active: boolean;
  currency: string;
  unit_amount: number | null;
  recurring: { interval: string; interval_count: number } | null;
};

type Subscription = {
  id: string;
  livemode: boolean;
  status: string;
  canceled_at: number | null;
  cancel_at_period_end: boolean;
  cancel_at?: number | null;
  collection_method?: string;
  pause_collection?: unknown;
  schedule?: unknown;
  items: { has_more: boolean; data: { price: Price; quantity: number; current_period_end: number }[] };
};

type Session = {
  id: string;
  livemode: boolean;
  client_reference_id: string | null;
  mode: string;
  metadata: Record<string, string> | null;
  status: string;
  payment_status: string;
  amount_total: number | null;
  amount_subtotal?: number | null;
  currency: string | null;
  customer: string | null;
  created: number;
  expires_at: number;
  success_url: string | null;
  url: string | null;
  subscription: Subscription | string | null;
};

type Page<T> = { data: T[]; has_more: boolean };

export const billingReference = (account: string) =>
  'ss-' + createHash('sha256').update(account).digest('hex').slice(0, 32);

const plans = ['monthly', 'annual'] as const;
type Checkout = { url: string; id?: string };
export class InvalidReferral extends Error {}
const pending = new Map<string, { code?: string; coupon?: string; plan: ProPlan; request: Promise<Checkout> }>();
const legacyAmounts = { monthly: 2990, annual: 29900 };
const date = (unix: number) => new Date(unix * 1000).toISOString();

function matchesPrice(price: Price, plan: ProPlan, id: string, live: boolean, amount: number = proPlans[plan].price) {
  return price.id === id && price.livemode === live && price.currency === 'brl' &&
    price.unit_amount === amount && price.recurring?.interval === proPlans[plan].interval &&
    price.recurring.interval_count === 1;
}

function checkoutUrl(value: string | null) {
  if (!value) throw Error('Checkout sem endereço');
  if (new URL(value).origin !== checkoutOrigin) throw Error('Endereço de checkout inválido');
  return value;
}

export class StripeRejected extends Error {}
export class ConnectNotEnabled extends Error {}

export function stripeBilling(url: URL, dev: boolean, env = process.env) {
  const config = billingConfig(url, dev, env);
  if (!config) throw Error('Configure a Stripe');
  const { key, live, prices, legacy } = config;

  async function request<T>(path: string, method = 'GET', body?: URLSearchParams | Record<string, unknown>, idempotencyKey?: string): Promise<T> {
    const v2 = path.startsWith('v2/core/');
    const response = await fetch('https://api.stripe.com/' + (v2 ? path : 'v1/' + path), {
      method, body: body instanceof URLSearchParams ? body : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(path === 'invoices/create_preview' ? 2000 : 8000),
      headers: {
        Authorization: 'Bearer ' + key,
        'Stripe-Version': v2 ? '2026-12-16.endive' : '2026-11-18.endive',
        ...(v2 ? { 'Content-Type': 'application/json' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
    });
    if (!response.ok) {
      if ((path === 'accounts' || path === 'v2/core/accounts') && method === 'POST' && response.status === 400) {
        const body = await response.json().catch(() => null);
        if (body?.error?.message?.includes("signed up for Connect")) throw new ConnectNotEnabled();
      }
      if (path === 'subscriptions' && method === 'POST' && [400,402].includes(response.status)) throw new StripeRejected('Assinatura recusada pela Stripe');
      throw Error('Falha na consulta à Stripe');
    }
    return response.json();
  }

  function checkoutPlan(session: Session) {
    if (session.livemode !== live || session.mode !== 'subscription' ||
        !session.id.startsWith(live ? 'cs_live_' : 'cs_test_') || !session.client_reference_id ||
        !/^ss-[a-f0-9]{32}$/.test(session.client_reference_id) || session.currency !== 'brl') return;
    const id = session.metadata?.streamer_price;
    const subtotal = session.amount_subtotal ?? session.amount_total;
    const total = session.amount_total;
    if (!id || subtotal === null || total === null || total < 0 || total > subtotal ||
        (!session.metadata?.ss_promotion && total !== subtotal)) return;
    return plans.find(plan => (id === prices[plan] && subtotal === proPlans[plan].price) ||
      (subtotal === legacyAmounts[plan] && (id === legacy[plan] ||
        (!live && !legacy[plan] && session.status === 'complete' && id === prices[plan]))));
  }

  function readSubscription(session: Session, plan: ProPlan) {
    const sub = session.subscription;
    if (session.status !== 'complete' || !sub || typeof sub === 'string' || sub.livemode !== live ||
        !/^sub_[a-zA-Z0-9]+$/.test(sub.id) || sub.items?.has_more !== false || sub.items.data.length !== 1) return;
    const [item] = sub.items.data;
    const id = session.metadata!.streamer_price;
    const amount = session.amount_subtotal ?? session.amount_total;
    if (amount === null || item.quantity !== 1 || !matchesPrice(item.price, plan, id, live, amount)) return;
    return {
      id: sub.id,
      amount,
      promotion: session.metadata?.ss_promotion,
      status: sub.status,
      currentPeriodEnd: date(item.current_period_end),
      canceledAt: sub.status === 'canceled' && sub.canceled_at ? date(sub.canceled_at) : undefined,
      cancelsAtPeriodEnd: sub.cancel_at_period_end,
      cancelAt: sub.cancel_at,
      automatic: sub.collection_method === 'charge_automatically' && !sub.pause_collection && !sub.schedule,
    };
  }

  async function sessions(reference?: string, customer?: string) {
    const rows = [];
    const seen = new Set<string>();
    const query = new URLSearchParams({ limit: '100', 'expand[]': 'data.subscription' });
    if (customer) query.set('customer', customer);
    for (;;) {
      const { data, has_more } = await request<Page<Session>>('checkout/sessions?' + query);
      if (!Array.isArray(data) || typeof has_more !== 'boolean') throw Error('Resposta inválida da Stripe');
      for (const session of data) {
        if ((reference && session.client_reference_id !== reference) || (customer && session.customer !== customer)) continue;
        const plan = checkoutPlan(session);
        if (plan) rows.push({ session, plan, subscription: readSubscription(session, plan) });
        else if (reference && session.status !== 'expired') throw Error('Checkout incompatível');
      }
      if (!has_more) return rows;
      const cursor = data.at(-1)?.id;
      if (!cursor || seen.has(cursor)) throw Error('Paginação inválida da Stripe');
      seen.add(cursor);
      query.set('starting_after', cursor);
    }
  }

  async function createCustomer(reference: string) {
    const customer = await request<{ id: string; livemode: boolean; metadata: Record<string, string> }>(
      'customers', 'POST', new URLSearchParams({ 'metadata[streamer_account]': reference }), 'customer-' + reference);
    if (!/^cus_[a-zA-Z0-9]+$/.test(customer.id) || customer.livemode !== live ||
        customer.metadata.streamer_account !== reference) throw Error('Cliente Stripe inválido');
    return customer.id;
  }

  async function verifiedPrice(plan: ProPlan) {
    const id = prices[plan];
    const price = await request<Price>('prices/' + encodeURIComponent(id));
    if (!price.active || !matchesPrice(price, plan, id, live)) throw Error('Preço da Stripe inválido');
    return id;
  }

  async function createCheckout(plan: ProPlan, reference: string, back: string, customer?: string, previous?: string, replace?: string, campaign?: string, promotion?: string, commission?: { partner:string; bps:number; recurring:boolean }) {
    const id = await verifiedPrice(plan);
    if (replace) {
      const expired = await request<Session>('checkout/sessions/' + encodeURIComponent(replace) + '/expire',
        'POST', undefined, 'expire-' + replace);
      if (expired.id !== replace || expired.client_reference_id !== reference ||
          expired.livemode !== live || expired.status !== 'expired') throw Error('Expiração do checkout não confirmada');
    }
    const body = new URLSearchParams({
      mode: 'subscription',
      client_reference_id: reference,
      'metadata[streamer_price]': id,
      'line_items[0][price]': id,
      'line_items[0][quantity]': '1',
      'allowed_payment_method_types[0]': 'card',
      locale: 'pt-BR',
      success_url: back,
      cancel_url: back,
    });
    if (campaign) body.set('metadata[ss_campaign]', campaign);
    if (commission && promotion) {
      body.set('subscription_data[metadata][ss_partner]',commission.partner);
      body.set('subscription_data[metadata][ss_bps]',String(commission.bps));
      body.set('subscription_data[metadata][ss_frequency]',commission.recurring ? 'recurring' : 'first');
      body.set('subscription_data[metadata][ss_promotion]',promotion);
    }
    if (promotion) {
      body.set('metadata[ss_promotion]', promotion);
      body.set('discounts[0][promotion_code]', promotion);
    }
    if (customer) body.set('customer', customer);
    const session = await request<Session>('checkout/sessions', 'POST', body, reference + '-' + (previous ?? 'first'));
    if (checkoutPlan(session) !== plan || session.metadata?.streamer_price !== id ||
        session.metadata?.ss_promotion !== promotion || session.client_reference_id !== reference ||
        (customer && session.customer !== customer) || session.success_url !== back ||
        session.status !== 'open') throw Error('Checkout da Stripe inválido');
    return { url: checkoutUrl(session.url), id: session.id };
  }

  async function cancelSubscription(id: string, scheduled = live) {
    const path = 'subscriptions/' + encodeURIComponent(id);
    const result = scheduled
      ? await request<Subscription>(path, 'POST', new URLSearchParams({ cancel_at_period_end: 'true' }))
      : await request<Subscription>(path, 'DELETE');
    if (result.id !== id || result.livemode !== live ||
        (scheduled ? !result.cancel_at_period_end && result.status !== 'canceled' : result.status !== 'canceled')) {
      throw Error('Cancelamento não confirmado');
    }
  }

  return { live, prices, verifiedPrice, request, sessions, createCustomer, createCheckout, cancelSubscription };
}

export function billing(url: URL, dev: boolean, account: string, env = process.env) {
  const stripe = stripeBilling(url, dev, env);
  const back = url.origin + '/conta/faturamento/';
  const reference = billingReference(account);

  async function status() {
    const customer = stripe.live ? await stripeCustomer(account, env) : undefined;
    const checkouts = stripe.live && !customer ? [] : await stripe.sessions(reference, customer);
    const paid = checkouts.filter(row => row.session.payment_status === 'paid' && row.session.status === 'complete');
    const first = paid.at(-1);
    const campaign = first?.session.metadata?.ss_campaign;
    if (campaign && first?.subscription && ['active','canceled','past_due'].includes(first.subscription.status)
        && env.STREAMER_ACCOUNTS_DATABASE_URL) {
      await creditReferral(account, first.session.id, campaign, env).catch(() => console.warn('[affiliates] Crédito pendente'));
    }
    const trial = await campaignBilling(stripe,account);
    const recurring = trial?.subscription;
    const planStates = plans.map(plan => {
      if (recurring && trial.plan === plan && !['canceled','incomplete_expired'].includes(recurring.status)) {
        const active = recurring.paid && Date.parse(recurring.currentPeriodEnd) > Date.now() ? recurring : undefined;
        return { plan, active, manageable: recurring };
      }
      const active = checkouts.find(row => row.plan === plan && row.session.payment_status === 'paid' &&
        row.subscription?.status === 'active' &&
        (!stripe.live || Date.parse(row.subscription.currentPeriodEnd) > Date.now()))?.subscription;
      const manageable = active ?? checkouts.find(row => row.plan === plan && row.subscription &&
        ['active', 'past_due', 'unpaid', 'trialing', 'paused'].includes(row.subscription.status))?.subscription;
      return { plan, active, manageable };
    });
    const open = checkouts.find(({ session }) => session.status === 'open');
    const blocked = checkouts.some(({ session, subscription }) => session.status === 'complete' &&
      (!subscription || !['canceled', 'incomplete_expired'].includes(subscription.status)));
    return {
      previouslyPaid: !!paid.length || !!recurring?.paid,
      campaignPending: !!trial?.pending,
      recurring,
      recurringPlan: trial?.plan,
      active: planStates.find(item => item.active)?.plan,
      plans: planStates,
      open: open && {
        id: open.session.id, plan: open.plan,
        price: open.session.metadata?.streamer_price,
        promotion: open.session.metadata?.ss_promotion,
        url: open.session.success_url === back ? checkoutUrl(open.session.url) : undefined,
      },
      blocked: blocked || !!trial?.pending || !!recurring && !['canceled','incomplete_expired'].includes(recurring.status),
      previous: checkouts[0]?.session.id,
      latestCheckout: checkouts[0] && {
        id: checkouts[0].session.id,
        status: checkouts[0].session.status,
        plan: checkouts[0].plan,
        expiresAt: checkouts[0].session.expires_at * 1000,
      },
      customer,
    };
  }

  async function start(plan: ProPlan, code?: string, coupon?: string): Promise<Checkout> {
    const state = await status();
    if (code && (state.active || state.blocked || state.open || state.previouslyPaid ||
        !await linkReferral(account, code, true))) throw new InvalidReferral();
    if (state.active) return { url: back };
    if (state.blocked) throw Error('Assinatura pendente');
    const offer = coupon ? await eligiblePromotion(stripe, coupon) : undefined;
    const promotion = offer?.id;
    if (state.open) {
      if (!state.open.url) throw Error('Já existe um checkout aberto em outro endereço');
      if (state.open.price === stripe.prices[plan] && state.open.promotion === promotion) {
        return { url: state.open.url, id: state.open.id };
      }
    }
    const customer = stripe.live && !state.customer
      ? await saveStripeCustomer(account, await stripe.createCustomer(reference), env)
      : state.customer;
    const campaign = !state.previouslyPaid && env.STREAMER_ACCOUNTS_DATABASE_URL
      ? await prepareReferral(account, env) : undefined;
    const partner = offer?.metadata.ss_partner ? await partnerById(offer.metadata.ss_partner) : null;
    const commission = partner?.account_id && partner.account_id !== account && partner.commission_bps > 0
      ? { partner:partner.id, bps:partner.commission_bps, recurring:partner.commission_recurring } : undefined;
    return stripe.createCheckout(plan, reference, back, customer, state.previous, state.open?.id, campaign, promotion, commission);
  }

  async function checkoutDetails(plan: ProPlan, code?: string, coupon?: string) {
    if (!sellingPro(url, dev, env)) throw Error('Checkout indisponível');
    const requestKey = (stripe.live ? 'live-' : 'test-') + reference;
    const current = pending.get(requestKey);
    if (current) {
      if (current.code !== code) throw new InvalidReferral();
      if (current.coupon !== coupon) throw new InvalidPromotion();
      if (current.plan !== plan) throw Error('Já existe um checkout em preparação');
      return current.request;
    }
    const prepare = () => start(plan, code, coupon);
    const request = (env.STREAMER_ACCOUNTS_DATABASE_URL && (env.STREAMER_AUTH_ISSUER || env.STREAMER_WEB_AUTH_ISSUER)
      ? lockedAccount(account,prepare) : prepare()).finally(() => pending.delete(requestKey));
    pending.set(requestKey, { plan, code, coupon, request });
    return request;
  }

  async function checkout(plan: ProPlan) {
    return (await checkoutDetails(plan)).url;
  }

  async function cancel(plan: ProPlan, expectedId: string) {
    const item = (await status()).plans.find(item => item.plan === plan);
    const scheduled = stripe.live || !!(item?.manageable && 'campaign' in item.manageable);
    const subscription = scheduled ? item?.manageable : item?.active;
    if (!subscription || subscription.id !== expectedId) throw Error('Assinatura indisponível');
    if (scheduled && subscription.cancelsAtPeriodEnd) return false;
    await stripe.cancelSubscription(subscription.id,scheduled);
    return true;
  }

  return { checkout, checkoutDetails, status, cancel };
}

export async function upcomingCharge(url: URL, dev: boolean, customer: string, subscriptionId: string, accessEndsAt: number) {
  try {
    const stripe = stripeBilling(url, dev);
    const invoice = await stripe.request<{
      customer: string;
      livemode: boolean;
      parent?: { subscription_details?: { subscription: string } };
      next_payment_attempt: number | null;
      amount_due: number;
      currency: string;
      collection_method: string;
    }>('invoices/create_preview', 'POST', new URLSearchParams({
      subscription: subscriptionId, customer: customer,
    }));
    if (invoice.customer !== customer || invoice.livemode !== stripe.live ||
        invoice.parent?.subscription_details?.subscription !== subscriptionId ||
        invoice.collection_method !== 'charge_automatically' || !invoice.next_payment_attempt ||
        !Number.isSafeInteger(invoice.next_payment_attempt * 1000) || invoice.next_payment_attempt * 1000 < accessEndsAt ||
        !Number.isSafeInteger(invoice.amount_due) || invoice.amount_due <= 0) return;
    return {
      nextChargeAt: invoice.next_payment_attempt * 1000,
      nextChargeBrlCents: invoice.currency === 'brl' ? invoice.amount_due : undefined,
    };
  } catch {
    return;
  }
}
