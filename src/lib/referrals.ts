import { randomBytes } from 'node:crypto';
import type { AstroCookies } from 'astro';
import { deviceDb } from './device-sessions.ts';

export const referralCookie = 'ss_ref';
import { validCode } from './referral-link.ts';
export { validCode };

export async function rememberReferral(cookies: AstroCookies, url: URL, code: string) {
  if (!validCode(code) || !(await deviceDb()`SELECT 1 FROM ss_affiliates WHERE code=${code}`).length) return false;
  cookies.set(referralCookie, code, { path: '/', httpOnly: true, secure: url.protocol === 'https:',
    sameSite: 'lax', maxAge: 90 * 86400 });
  return true;
}

export async function affiliate(id: string) {
  const sql = deviceDb();
  const [row] = await sql`SELECT code, pro_until FROM ss_affiliates WHERE account_id=${id}`;
  if (row) return row;
  const [created] = await sql`INSERT INTO ss_affiliates(account_id,code)
    VALUES (${id},${randomBytes(6).toString('hex').toUpperCase()})
    ON CONFLICT(account_id) DO UPDATE SET account_id=excluded.account_id RETURNING code,pro_until`;
  return created;
}

export async function linkReferral(id: string, input: string, manual = false) {
  const code = input.trim().toUpperCase();
  if (!validCode(code)) return false;
  const rows = await deviceDb()`INSERT INTO ss_referrals(buyer,affiliate)
    SELECT ${id},account_id FROM ss_affiliates WHERE code=${code} AND account_id<>${id}
    ON CONFLICT(buyer) DO UPDATE SET affiliate=excluded.affiliate, linked_at=now()
      WHERE ${manual} AND ss_referrals.checkout IS NULL AND coalesce(ss_referrals.pending_until<=now(),true)
    RETURNING buyer`;
  return !!rows.length;
}

export async function captureReferral(cookies: AstroCookies, id: string) {
  const code = cookies.get(referralCookie)?.value;
  if (!code) return;
  await linkReferral(id, code);
  cookies.delete(referralCookie, { path: '/' });
}

export async function campaignHistory() {
  return deviceDb()`SELECT c.*, count(r.buyer)::int AS conversions FROM ss_referral_campaigns c
    LEFT JOIN ss_referrals r ON c.id=r.campaign GROUP BY c.id ORDER BY started_at DESC LIMIT 30`;
}

export async function referralSummary(id: string) {
  const [row] = await deviceDb()`SELECT count(*)::int AS invited, count(checkout)::int AS paid,
    coalesce(sum(days) FILTER (WHERE redeemed_at IS NULL),0)::int AS balance,
    coalesce(sum(days),0)::int AS earned FROM ss_referrals r
    LEFT JOIN ss_referral_campaigns c ON c.id=r.campaign WHERE affiliate=${id}`;
  return row;
}

export async function referralInfo(id: string) {
  const [row] = await deviceDb()`SELECT a.code, r.pending_until>now() AS pending, r.checkout,
    (SELECT days FROM ss_referral_campaigns WHERE stopped_at IS NULL) AS days,
    (SELECT name FROM ss_referral_campaigns WHERE stopped_at IS NULL) AS name
    FROM (SELECT ${id}::text AS id) u LEFT JOIN ss_referrals r ON r.buyer=u.id
    LEFT JOIN ss_affiliates a ON a.account_id=r.affiliate`;
  return row;
}

// Freeze the campaign on the Stripe session, never on the browser or the return URL.
export async function prepareReferral(id: string, env = process.env) {
  const [row] = await deviceDb(env)`UPDATE ss_referrals r SET pending_until=now()+interval '3 days', checked_at=now()
    WHERE r.buyer=${id} AND r.checkout IS NULL
    RETURNING coalesce((SELECT id::text FROM ss_referral_campaigns WHERE stopped_at IS NULL),'none') AS id`;
  return row?.id as string | undefined;
}

export async function creditReferral(id: string, checkout: string, campaign: string, env = process.env) {
  if (campaign !== 'none' && !/^[a-f0-9-]{36}$/.test(campaign)) return;
  await deviceDb(env)`UPDATE ss_referrals r SET checkout=${checkout},campaign=${campaign==='none' ? null : campaign},credited_at=now(),pending_until=NULL
    WHERE buyer=${id} AND checkout IS NULL`;
}

export async function redeemDays(id: string) {
  const sql = deviceDb();
  const [, [row]] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${id},0))`,
    sql`WITH claimed AS (
    UPDATE ss_referrals r SET redeemed_at=now() FROM ss_referral_campaigns c
    WHERE affiliate=${id} AND c.id=r.campaign AND redeemed_at IS NULL
      AND NOT EXISTS(SELECT FROM ss_pro_trials WHERE account_id=${id} AND revoked_at IS NULL
        AND (ends_at>clock_timestamp() OR checkout_id IS NOT NULL AND subscription_id IS NULL))
    RETURNING c.days
  ) UPDATE ss_affiliates SET pro_until=greatest(now(),pro_until)+(SELECT sum(days) FROM claimed)*interval '1 day'
    WHERE account_id=${id} AND EXISTS (SELECT FROM claimed) RETURNING pro_until`,
  ]);
  return !!row;
}
