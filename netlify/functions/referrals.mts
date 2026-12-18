import { deviceDb } from '../../src/lib/device-sessions';
import { billing, billingAvailable } from '../../src/lib/billing';
import { siteOrigin } from '../../src/lib/desktop-origin';

// Catch completed checkouts even if the buyer closed Stripe before returning.
export default async () => {
  const url = new URL(siteOrigin);
  if (process.env.CONTEXT !== 'production' || !billingAvailable(url, false)) return;
  const rows = await deviceDb()`UPDATE ss_referrals SET checked_at=now() WHERE buyer IN (
    SELECT buyer FROM ss_referrals WHERE pending_until>now() AND checked_at < now() - CASE
      WHEN pending_until > now()+interval '71 hours' THEN interval '10 minutes'
      WHEN pending_until > now()+interval '48 hours' THEN interval '2 hours'
      ELSE interval '12 hours' END
    ORDER BY checked_at LIMIT 10 FOR UPDATE SKIP LOCKED
  ) RETURNING buyer`;
  await Promise.all(rows.map(({buyer}) => billing(url, false, buyer).status()
    .catch(() => console.warn('[affiliates] Falha ao consultar checkout'))));
};
export const config = { schedule: '*/15 * * * *' };
