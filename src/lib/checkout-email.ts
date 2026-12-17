import { billing, localBilling } from './billing.ts';
import { siteOrigin } from './desktop-origin.ts';
import { emailDb, publishedEmail } from './email-studio.ts';
import type { ProPlan } from './pro-plans.ts';
import { sendResendMail } from './resend-mail.ts';

export function checkoutEmailEnabled() {
  return process.env.STREAMER_CHECKOUT_EMAIL === 'true';
}

export async function recordCheckoutLead(account: { id: string; email: string }, plan: ProPlan, checkoutId: string, live: boolean) {
  await emailDb()`INSERT INTO ss_checkout_leads (account_id, live, email, plan, checkout_id)
    VALUES (${account.id},${live},${account.email},${plan},${checkoutId})
    ON CONFLICT (account_id, live) DO UPDATE SET email=excluded.email, plan=excluded.plan,
      checkout_id=excluded.checkout_id, authorized_at=now(), opted_out_at=NULL, attempted_at=NULL, sent_at=NULL
    WHERE ss_checkout_leads.attempted_at IS NULL OR ss_checkout_leads.attempted_at < now() - interval '30 days'`;
}

export async function checkoutLeads(live: boolean) {
  return emailDb()`SELECT account_id, email, plan, authorized_at, opted_out_at, attempted_at, sent_at
    FROM ss_checkout_leads WHERE live=${live} AND authorized_at > now() - interval '30 days'
    ORDER BY authorized_at DESC LIMIT 100`;
}

export async function unsubscribeCheckout(token: string) {
  await emailDb()`UPDATE ss_checkout_leads SET opted_out_at=now()
    WHERE unsubscribe_token=${token} AND opted_out_at IS NULL`;
}

export async function recoverCheckout(url: URL, dev: boolean, accountId: string) {
  if (!checkoutEmailEnabled() || (!dev && url.origin !== siteOrigin) || (dev && !localBilling(url, dev))) return 'unavailable';
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) return 'not-configured';
  const content = await publishedEmail('checkout.abandoned');
  if (!content) return 'unpublished';
  const sql = emailDb();
  const [lead] = await sql`SELECT email, plan, checkout_id, authorized_at FROM ss_checkout_leads
    WHERE account_id=${accountId} AND live=${!dev} AND opted_out_at IS NULL AND attempted_at IS NULL
      AND authorized_at > now() - interval '30 days'`;
  if (!lead) return 'ineligible';
  const state = await billing(url, dev, accountId).status();
  const latest = state.latestCheckout;
  if (state.active || state.blocked || state.open || latest?.status !== 'expired' || latest.id !== lead.checkout_id ||
      !(latest.expiresAt > Date.parse(lead.authorized_at))) return 'ineligible';
  const { renderEmail } = await import('./email-content.ts');
  const [claimed] = await sql`UPDATE ss_checkout_leads SET attempted_at=now()
    WHERE account_id=${accountId} AND live=${!dev} AND opted_out_at IS NULL AND attempted_at IS NULL
      AND authorized_at=${lead.authorized_at} AND email=${lead.email} AND checkout_id=${lead.checkout_id}
    RETURNING unsubscribe_token`;
  if (!claimed) return 'ineligible';
  const unsubscribe = url.origin + '/emails/cancelar/?k=' + claimed.unsubscribe_token;
  const message = renderEmail(content, url.origin + '/conta/faturamento/', { unsubscribe });
  const result = await sendResendMail(dev ? 'delivered@resend.dev' : lead.email, message, 'checkout-recovery/' + claimed.unsubscribe_token);
  if (result === 'sent') {
    await sql`UPDATE ss_checkout_leads SET sent_at=now() WHERE unsubscribe_token=${claimed.unsubscribe_token}`;
  }
  return result;
}
