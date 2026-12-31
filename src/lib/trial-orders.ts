import { Client } from '@neondatabase/serverless';
import { deviceDb } from './device-sessions.ts';
import type { ProPlan } from './pro-plans.ts';
import type { stripeBilling } from './billing.ts';

type Stripe = ReturnType<typeof stripeBilling>;
export type Order = {
  id: string;
  account_id: string;
  source: string;
  plan: ProPlan;
  days: number;
  checkout_id: string;
  price_id: string;
  amount_cents: number;
  live: boolean;
  customer_id: string;
  subscription_id: string | null;
  started_at: string;
  ends_at: string;
};
export type CampaignSubscription = {
  id: string;
  customer: string;
  livemode: boolean;
  status: string;
  metadata: Record<string, string>;
  trial_start: number;
  trial_end: number;
  cancel_at_period_end: boolean;
  cancel_at?: number | null;
  collection_method?: string;
  pause_collection?: unknown;
  schedule?: unknown;
  canceled_at: number | null;
  items: {
    has_more: boolean;
    data: {
      quantity: number;
      current_period_end: number;
      current_period_start: number;
      price: { id: string; currency: string; unit_amount: number };
    }[];
  };
  latest_invoice: {
    status: string;
    amount_paid: number;
    customer: string;
    currency: string;
    lines: { data: { period: { start: number; end: number }; amount: number }[] };
  } | null;
};

export async function lockedAccount<T>(id: string, work: (client: Client) => Promise<T>) {
  const client = new Client({ connectionString: process.env.STREAMER_ACCOUNTS_DATABASE_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [id]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

export function campaignSecret(dev: boolean) {
  return dev ? process.env.STRIPE_TRIAL_WEBHOOK_SECRET : process.env.STRIPE_LIVE_TRIAL_WEBHOOK_SECRET;
}

export function campaignPeriod(order: Order, sub: CampaignSubscription) {
  const [item] = sub.items.data;
  if (
    !/^sub_[a-zA-Z0-9]+$/.test(sub.id) ||
    (order.subscription_id && sub.id !== order.subscription_id) ||
    sub.livemode !== order.live ||
    sub.customer !== order.customer_id ||
    sub.metadata.ss_order !== order.id ||
    sub.metadata.ss_campaign !== order.source ||
    sub.items.has_more ||
    sub.items.data.length !== 1 ||
    item.quantity !== 1 ||
    item.price.id !== order.price_id ||
    item.price.currency !== 'brl' ||
    item.price.unit_amount !== order.amount_cents ||
    !Number.isSafeInteger(sub.trial_start) ||
    sub.trial_end - sub.trial_start !== order.days * 86400 ||
    Math.abs(sub.trial_start * 1000 - new Date(order.started_at).getTime()) > 300000 ||
    (order.subscription_id && sub.trial_end * 1000 !== new Date(order.ends_at).getTime())
  )
    throw Error('Assinatura incompatível');
  const invoice = sub.latest_invoice;
  if (sub.status === 'trialing' && (!invoice || invoice.amount_paid !== 0 || invoice.customer !== sub.customer))
    throw Error('Fatura inicial incompatível');
  const paid =
    sub.status === 'active' &&
    Number.isSafeInteger(item.current_period_end) &&
    invoice?.status === 'paid' &&
    invoice.amount_paid >= order.amount_cents &&
    invoice.customer === sub.customer &&
    invoice.currency === 'brl' &&
    item.current_period_start >= sub.trial_end &&
    item.current_period_start * 1000 <= Date.now() &&
    invoice.lines.data.some(
      (line) =>
        line.amount > 0 &&
        line.period.start === item.current_period_start &&
        line.period.end === item.current_period_end,
    );
  return {
    id: sub.id,
    amount: order.amount_cents,
    status: sub.status,
    promotion: undefined,
    currentPeriodEnd: new Date((paid ? item.current_period_end : sub.trial_end) * 1000).toISOString(),
    cancelsAtPeriodEnd: sub.cancel_at_period_end,
    cancelAt: sub.cancel_at,
    automatic: sub.collection_method === 'charge_automatically' && !sub.pause_collection && !sub.schedule,
    campaign: order.source,
    paid,
  };
}

export async function reconcileOrder(stripe: Stripe, order: Order, id: string) {
  if (!/^sub_[a-zA-Z0-9]+$/.test(id)) throw Error('Assinatura inválida');
  const sub = await stripe.request<CampaignSubscription>('subscriptions/' + id + '?expand[]=latest_invoice');
  if (sub.id !== id) throw Error('Assinatura inválida');
  const period = campaignPeriod(order, sub);
  if (!order.subscription_id) {
    if (!['trialing', 'active', 'past_due', 'canceled'].includes(sub.status)) throw Error('Aguardando a Stripe');
    const [updated] =
      await deviceDb()`UPDATE ss_pro_trials SET subscription_id=${id},confirmed_at=coalesce(confirmed_at,now()),
      started_at=to_timestamp(${sub.trial_start}),ends_at=to_timestamp(${sub.trial_end})
      WHERE id=${order.id} AND (subscription_id IS NULL OR subscription_id=${id}) RETURNING id`;
    if (!updated) throw Error('Conflito na confirmação');
  }
  return period;
}

export async function campaignBilling(stripe: Stripe, id: string) {
  if (
    !process.env.STREAMER_ACCOUNTS_DATABASE_URL ||
    (!process.env.STREAMER_AUTH_ISSUER && !process.env.STREAMER_WEB_AUTH_ISSUER)
  )
    return;
  const [row] = await deviceDb()`SELECT t.*,c.days FROM ss_pro_trials t JOIN ss_pro_campaigns c ON c.id=t.source
    WHERE t.account_id=${id} AND t.live=${stripe.live} ORDER BY t.started_at DESC LIMIT 1`;
  if (!row) return;
  const order = row as Order;
  let subscriptionId = order.subscription_id;
  if (!subscriptionId) {
    const query = new URLSearchParams({ customer: order.customer_id, status: 'all', limit: '100' });
    const list = await stripe.request<{ data: CampaignSubscription[] }>('subscriptions?' + query);
    subscriptionId = list.data.find((sub) => sub.metadata.ss_order === order.id)?.id ?? null;
    if (!subscriptionId) return { plan: order.plan, pending: true };
  }
  const subscription = await reconcileOrder(stripe, order, subscriptionId);
  return { plan: order.plan, subscription };
}
