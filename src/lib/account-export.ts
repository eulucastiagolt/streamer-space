import type { APIContext } from 'astro';
import { billing, billingAvailable } from './billing';
import { deviceDb } from './device-sessions';
import { emailDb } from './email-studio';
import { benefit } from './partnerships';
import type { currentWebAccount } from './streamer-web-login';

type Account = NonNullable<Awaited<ReturnType<typeof currentWebAccount>>>;

export async function accountExport(account: Account, url: APIContext['url']) {
  const sql = deviceDb();
  const dev = import.meta.env.DEV;
  const [records, subscription, activeBenefit, checkoutEmail] = await Promise.all([
    sql.transaction([
      sql`SELECT code, pro_until FROM ss_affiliates WHERE account_id=${account.id}`,
      sql`SELECT linked_at, credited_at, redeemed_at, c.days FROM ss_referrals r
        LEFT JOIN ss_referral_campaigns c ON c.id=r.campaign WHERE affiliate=${account.id}`,
      sql`SELECT linked_at, credited_at FROM ss_referrals WHERE buyer=${account.id}`,
      sql`SELECT display_name, updated_at FROM streamer_accounts WHERE id=${account.id}`,
      sql`SELECT device_name, created_at, expires_at, last_seen_at FROM ss_device_sessions WHERE account_id=${account.id}`,
      sql`SELECT day, tts_characters, youtube_requests, youtube_streams FROM ss_api_account_daily WHERE account_id=${account.id} ORDER BY day`,
      sql`SELECT id, kind, status, created_at, updated_at FROM ss_privacy_requests WHERE account_id=${account.id} ORDER BY created_at`,
    ]),
    billingAvailable(url, dev) ? billing(url, dev, account.id).status() : null,
    benefit(account.id),
    process.env.STREAMER_BENEFITS_DATABASE_URL
      ? emailDb()`SELECT plan, authorized_at, opted_out_at, sent_at FROM ss_checkout_leads WHERE account_id=${account.id} AND live=${!dev}`
      : [],
  ]);
  const [affiliate, referrals, referred, profile, devices, apiUsage, requests] = records;
  return {
    revision: 2,
    affiliate: affiliate[0] ?? null, referrals, referred: referred[0] ?? null,
    generatedAt: new Date().toISOString(),
    account: { id: account.id, email: account.email, emailVerified: account.emailVerified, profile: profile[0] ?? null },
    devices,
    apiUsage,
    requests,
    checkoutEmail,
    subscription: subscription && subscription.plans.map(({ plan, active, manageable }) => {
      const state = active ?? manageable;
      return {
        plan, active: !!active, status: state?.status ?? null,
        currentPeriodEnd: state?.currentPeriodEnd ?? null, cancelsAtPeriodEnd: state?.cancelsAtPeriodEnd ?? null,
      };
    }),
    benefit: activeBenefit && { expiresAt: activeBenefit.until },
  };
}
