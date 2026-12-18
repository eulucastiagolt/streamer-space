import type { APIRoute } from 'astro';
import '../../../../lib/local-env.ts';
import { streamerIdentity } from '../../../../lib/streamer-account.ts';
import { referralLink } from '../../../../lib/referral-link.ts';
import { desktopOrigin, siteOrigin } from '../../../../lib/desktop-origin.ts';
import { affiliate, referralInfo, referralSummary, linkReferral, redeemDays, validCode } from '../../../../lib/referrals.ts';
import { billing, billingAvailable } from '../../../../lib/billing.ts';
import { benefit } from '../../../../lib/partnerships.ts';

export const prerender = false;
const headers = { 'Cache-Control': 'private, no-store' };
const error = (status: number, code: string) => Response.json({ error: { code } }, { status, headers });

const handle: APIRoute = async ({ request, url }) => {
  const dev = import.meta.env?.DEV === true;
  if (!desktopOrigin(url, dev)) return error(404, 'not_found');
  try {
    const account = await streamerIdentity(request);
    if (!account) return error(401, 'authentication_required');
    const { id } = account;
    if (request.method === 'GET') {
      const [owner, totals, info] = await Promise.all([affiliate(id), referralSummary(id), referralInfo(id)]);
      const until = owner.pro_until && new Date(owner.pro_until);
      return Response.json({
        code: owner.code, link: referralLink(dev ? url.origin : siteOrigin, owner.code),
        registrations: totals.invited, subscribers: totals.paid,
        earnedDays: totals.earned, availableDays: totals.balance,
        proUntil: until && until > new Date() ? until.toISOString() : null,
        campaign: info.days ? { name: info.name, daysPerSubscription: info.days } : null,
        appliedCode: info.code ?? null, referralPending: !!info.pending, referralConverted: !!info.checkout,
      }, { headers });
    }
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return error(415, 'json_required');
    const body = await request.json().catch(() => null);
    if (body?.action !== 'link' && body?.action !== 'redeem') return error(400, 'invalid_request');
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    if (body.action === 'link' && !validCode(code)) return error(400, 'invalid_code');
    if (!billingAvailable(url, dev)) return error(503, 'billing_unavailable');
    const state = await billing(url, dev, id).status();
    if (body.action === 'link') {
      if (state.previouslyPaid || state.active || state.blocked || state.open) return error(409, 'referral_locked');
      if (!await linkReferral(id, code, true)) return error(409, 'code_not_applied');
    } else {
      if (state.active || state.blocked || state.open || await benefit(id)) return error(409, 'redemption_locked');
      if (!await redeemDays(id)) return error(409, 'no_days_available');
    }
    return Response.json({ ok: true }, { headers });
  } catch {
    return error(503, 'referrals_unavailable');
  }
};

export const GET = handle;
export const POST = handle;
