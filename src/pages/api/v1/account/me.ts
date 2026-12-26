import { readLive } from '../../../../lib/tiktok-live';
import { planRules } from '../../../../lib/plan-rules';
import type { APIRoute } from 'astro';
import { streamerIdentity } from '../../../../lib/streamer-account';
import { benefit } from '../../../../lib/partnerships';
import { readProfile } from '../../../../lib/streamer-profile';
import { desktopProfile } from '../../../../lib/desktop-profile';
import { billing, billingAvailable } from '../../../../lib/billing';
import { campaignsAvailable, desktopPlan, signupTrial, trialState } from '../../../../lib/pro-trials';
import '../../../../lib/local-env';

export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const account = await streamerIdentity(request);
    if (!account) return Response.json({ error: { code: 'authentication_required' } }, { status: 401, headers });
    const [profile, grant, tiktokLive, identity, state] = await Promise.all([
      readProfile(account.id).catch(() => undefined),
      benefit(account.id).catch(() => undefined),
      readLive(account.id).catch(() => undefined),
      desktopProfile(account.id).catch(() => null),
      billingAvailable(url, import.meta.env.DEV)
        ? billing(url, import.meta.env.DEV, account.id).status()
        : undefined,
    ]);
    const trials =
      'sessionId' in account && typeof account.sessionId === 'string'
        ? await signupTrial(account.id, url, account.sessionId)
        : await trialState(account.id);
    if (trials.status === 401)
      return Response.json({ error: { code: 'authentication_required' } }, { status: 401, headers });
    if (grant === undefined || !campaignsAvailable(url, import.meta.env.DEV)) delete trials.offer;
    const access = desktopPlan(!!grant, trials, state);
    const plan = grant === undefined && access.plan === 'free' ? undefined : access.plan;
    return Response.json(
      {
        account: {
          id: account.id,
          expiresAt: account.expiresAt,
          tiktokLive,
          photo: identity?.photo,
          email: identity?.email ?? null,
          createdAt: identity?.createdAt ?? null,
          name: profile?.display_name || undefined,
          ...access,
          plan,
          planRules: plan ? planRules[plan === 'pro_trial' ? 'pro' : plan] : undefined,
          partnership: grant ? { plan: 'pro', expiresAt: grant.until } : null,
        },
      },
      { headers },
    );
  } catch {
    return Response.json({ error: { code: 'auth_unavailable' } }, { status: 503, headers });
  }
};
