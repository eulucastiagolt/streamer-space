import { partnerById } from './partner-program.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { stripeBilling } from './billing.ts';
import { promotionCode } from './promotion-code.ts';

type Stripe = ReturnType<typeof stripeBilling>;
type Promotion = {
  id: string;
  code: string;
  active: boolean;
  customer: string | null;
  expires_at: number | null;
  max_redemptions: number | null;
  times_redeemed: number;
  metadata: Record<string, string>;
  promotion?: { type: string; coupon?: string };
};

export class InvalidPromotion extends Error {}
export type SubscriptionDiscount = { percent: number; duration: 'once' | 'forever' };

const managed = (row: Promotion) => row.metadata?.ss_subscription_coupon === '1';

async function* promotions(stripe: Stripe, filters: Record<string, string> = {}) {
  const query = new URLSearchParams({ limit: '100', ...filters });
  const seen = new Set<string>();
  for (;;) {
    const { data, has_more } = await stripe.request<{ data: Promotion[]; has_more: boolean }>('promotion_codes?' + query);
    yield* data;
    if (!has_more) return;
    const cursor = data.at(-1)?.id;
    if (!cursor || seen.has(cursor)) throw Error('Paginação inválida da Stripe');
    seen.add(cursor);
    query.set('starting_after', cursor);
  }
}

function totals(row: Promotion) {
  const prior = Number(row.metadata.ss_prior_uses ?? 0);
  if (!Number.isSafeInteger(prior) || prior < 0) throw new InvalidPromotion();
  return {
    used: prior + row.times_redeemed,
    limit: row.max_redemptions === null ? null : prior + row.max_redemptions,
  };
}

export async function listPromotions(stripe: Stripe) {
  const rows = [];
  for await (const row of promotions(stripe)) if (managed(row) && row.metadata.ss_archived !== '1') rows.push({ ...row, ...totals(row) });
  return rows;
}

export async function eligiblePromotion(stripe: Stripe, code: string) {
  if (promotionCode(code) !== code) throw new InvalidPromotion();
  for await (const row of promotions(stripe, { code, active: 'true' })) {
    if (managed(row) && row.metadata.ss_archived !== '1' && row.active && !row.customer && row.code.toUpperCase() === code &&
        (row.expires_at === null || row.expires_at * 1000 > Date.now()) &&
        (row.max_redemptions === null || row.times_redeemed < row.max_redemptions)) return row;
  }
  throw new InvalidPromotion();
}

export async function findPromotion(stripe: Stripe, code: string) {
  return (await eligiblePromotion(stripe, code)).id;
}

export async function promotionDiscount(stripe: Stripe, code: string): Promise<SubscriptionDiscount | undefined> {
  const row = await eligiblePromotion(stripe, code);
  const coupon = row.promotion;
  if (coupon?.type !== 'coupon' || !coupon.coupon) return;
  const { valid, duration, percent_off: percent } = await stripe.request<{
    valid: boolean; duration: string; percent_off: number | null;
  }>('coupons/' + encodeURIComponent(coupon.coupon));
  if (valid && percent !== null && Number.isInteger(percent) && percent >= 1 && percent <= 99 &&
      (duration === 'once' || duration === 'forever')) return { percent, duration };
}

async function currentPromotion(stripe: Stripe, id: unknown) {
  if (typeof id !== 'string' || !/^promo_[a-zA-Z0-9]+$/.test(id)) throw new InvalidPromotion();
  const row = await stripe.request<Promotion>('promotion_codes/' + id);
  if (!managed(row) || row.metadata.ss_archived === '1') throw new InvalidPromotion();
  return row;
}

export async function savePromotion(stripe: Stripe, form: URLSearchParams, action: 'create' | 'edit' | 'link') {
  const old = action === 'create' ? null : await currentPromotion(stripe, form.get('id'));
  if (action === 'link' && old) {
    const partner = form.get('partner');
    if (!partner || old.metadata.ss_partner) throw new InvalidPromotion();
    form = new URLSearchParams({
      partner, code: old.code, name: old.metadata.ss_name, percent: old.metadata.ss_percent,
      duration: old.metadata.ss_duration, uses: String(totals(old).limit ?? ''),
    });
  }
  const code = promotionCode(form.get('code'));
  const name = String(form.get('name') ?? '').trim();
  const percent = Number(form.get('percent'));
  const duration = form.get('duration');
  const limit = form.get('uses')?.trim();
  if (limit && !/^[1-9][0-9]{0,5}$/.test(limit)) throw new InvalidPromotion();
  if (!code || !name || name.length > 40 || !Number.isInteger(percent) || percent < 1 || percent > 99 ||
      (duration !== 'once' && duration !== 'forever')) throw new InvalidPromotion();

  const total = limit ? Number(limit) : null;
  const partner = old?.metadata.ss_partner || form.get('partner') || undefined;
  if (partner && ((!old?.metadata.ss_partner && !await partnerById(partner)) || (form.get('partner') && form.get('partner') !== partner))) throw new InvalidPromotion();
  if (old) {
    if (!old.active || old.customer || old.expires_at !== null || (total !== null && total <= totals(old).used)) {
      throw new InvalidPromotion();
    }
    if (partner === old.metadata.ss_partner && old.code.toUpperCase() === code && old.metadata.ss_percent === String(percent) &&
        old.metadata.ss_duration === duration && totals(old).limit === total) {
      if (old.metadata.ss_name !== name) await updatePromotion(stripe, old.id, 'rename', name);
      return;
    }
  }

  for await (const row of promotions(stripe, { code, active: 'true' })) {
    if (row.id === old?.id) continue;
    if (!old && !row.customer && managed(row) && row.metadata.ss_partner === partner && row.metadata.ss_name === name && row.metadata.ss_percent === String(percent) &&
        row.metadata.ss_duration === duration && totals(row).limit === total) return;
    throw new InvalidPromotion();
  }

  const products = [...new Set(await Promise.all(Object.values(stripe.prices).map(async id => {
    const price = await stripe.request<{ product: string }>('prices/' + encodeURIComponent(id));
    if (!/^prod_[a-zA-Z0-9_-]+$/.test(price.product)) throw Error('Produto Stripe inválido');
    return price.product;
  })))].sort();
  const id = 'ss_' + createHash('sha256').update(JSON.stringify([code, name, percent, duration, products])).digest('hex').slice(0, 32);
  const coupon = new URLSearchParams({ id, name, percent_off: String(percent), duration });
  for (const product of products) coupon.append('applies_to[products][]', product);
  await stripe.request('coupons', 'POST', coupon, id).catch(async error => {
    const previous = await stripe.request<{ id: string; valid: boolean }>('coupons/' + id);
    if (previous.id !== id || !previous.valid) throw error;
  });
  const body = new URLSearchParams({
    code,
    'promotion[type]': 'coupon',
    'promotion[coupon]': id,
    'metadata[ss_subscription_coupon]': '1',
    'metadata[ss_name]': name,
    'metadata[ss_percent]': String(percent),
    'metadata[ss_duration]': duration,
  });
  if (partner) body.set('metadata[ss_partner]',partner);
  if (!old) {
    if (limit) body.set('max_redemptions', limit);
    await stripe.request('promotion_codes', 'POST', body);
    return;
  }

  const path = 'promotion_codes/' + old.id;
  const revision = randomUUID();
  let stopped: Promotion;
  try {
    stopped = await stripe.request<Promotion>(path, 'POST', new URLSearchParams({
      active: 'false', 'metadata[ss_revision]': revision,
    }), 'stop-' + old.id + '-' + (old.metadata.ss_revision ?? 'initial'));
  } catch (error) {
    stopped = await currentPromotion(stripe, old.id);
    if (stopped.active || stopped.metadata.ss_revision !== revision) throw error;
  }
  try {
    const { used } = totals(stopped);
    if (total !== null) {
      if (total <= used) throw new InvalidPromotion();
      body.set('max_redemptions', String(total - used));
    }
    body.set('metadata[ss_prior_uses]', String(used));
    body.set('metadata[ss_replaces]', old.id);
    await stripe.request('promotion_codes', 'POST', body, 'replace-' + revision);
  } catch (error) {
    for await (const row of promotions(stripe, { code, active: 'true' })) {
      if (managed(row) && row.metadata.ss_replaces === old.id) return updatePromotion(stripe, old.id, 'archive');
    }
    await stripe.request(path, 'POST', new URLSearchParams({ active: 'true' }));
    throw error;
  }
  await updatePromotion(stripe, old.id, 'archive');
}

export async function updatePromotion(stripe: Stripe, id: unknown, action: 'disable' | 'rename' | 'archive', name = '') {
  const row = await currentPromotion(stripe, id);
  const path = 'promotion_codes/' + row.id;
  const body = new URLSearchParams();
  if (action === 'archive') {
    if (row.active) throw new InvalidPromotion();
    body.set('metadata[ss_archived]', '1');
  } else if (action === 'rename') {
    if (!row.active || !name.trim() || name.trim().length > 40) throw new InvalidPromotion();
    body.set('metadata[ss_name]', name.trim());
  } else {
    body.set('active', 'false');
  }
  await stripe.request(path, 'POST', body);
}
