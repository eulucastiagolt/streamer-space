import { stripeBilling } from '../../src/lib/billing';
import { siteOrigin } from '../../src/lib/desktop-origin';
import { pendingCommissions, settleCommission } from '../../src/lib/partner-commissions';

export default async () => {
  if (process.env.CONTEXT!=='production' || !process.env.STRIPE_LIVE_PARTNER_WEBHOOK_SECRET) return;
  const stripe = stripeBilling(new URL(siteOrigin),false);
  const rows = await pendingCommissions(stripe.live);
  await Promise.all(rows.map(({invoice})=>settleCommission(stripe,invoice)
    .catch(()=>console.error('[partners] Falha ao processar comissão',invoice))));
};
export const config = { schedule:'*/5 * * * *' };
