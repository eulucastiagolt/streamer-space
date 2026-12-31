import { diagnose } from '../../../../lib/account-diagnostic';
import { readLive } from '../../../../lib/tiktok-live';
import { planRules } from '../../../../lib/plan-rules';
import type { APIRoute } from 'astro';
import { streamerIdentity } from '../../../../lib/streamer-account';
import { benefit } from '../../../../lib/partnerships';
import { readProfile } from '../../../../lib/streamer-profile';
import { desktopProfile } from '../../../../lib/desktop-profile';
import { billing, billingAvailable } from '../../../../lib/billing';
import {
  campaignsAvailable,
  desktopBillingSummary,
  desktopPlan,
  activateSignupTrial,
  trialState,
} from '../../../../lib/pro-trials';
import '../../../../lib/local-env';

export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
  const headers = { 'Cache-Control': 'private, no-store' };
  let stage = 'streamerIdentity';
  try {
    const account = await streamerIdentity(request);
    if (!account) return Response.json({ error: { code: 'authentication_required' } }, { status: 401, headers });
    stage = 'account';
    const hasBilling = billingAvailable(url, import.meta.env.DEV);
    const [profile, grant, tiktokLive, identity, state] = await Promise.all([
      readProfile(account.id).catch(() => undefined),
      benefit(account.id).catch(() => undefined),
      readLive(account.id).catch(() => undefined),
      desktopProfile(account.id).catch(() => null),
      hasBilling
        ? billing(url, import.meta.env.DEV, account.id)
            .status()
            .catch((error) => {
              diagnose('billing.status', error);
              return undefined;
            })
        : undefined,
    ]);
    const billingFailed = hasBilling && !state;
    const sid = 'sessionId' in account && typeof account.sessionId === 'string' ? account.sessionId : undefined;
    stage = 'trialState';
    let trials = await trialState(account.id, sid);
    if (sid && trials.status === 200 && trials.pending && !billingFailed) {
      try {
        trials = await activateSignupTrial(account.id, url, trials, sid);
      } catch (error) {
        diagnose('signupTrial', error);
        trials = await trialState(account.id, sid);
      }
    }
    if (trials.status === 401)
      return Response.json({ error: { code: 'authentication_required' } }, { status: 401, headers });
    if (trials.status !== 200) throw Error();
    stage = 'desktopPlan';
    if (grant === undefined || !campaignsAvailable(url, import.meta.env.DEV)) delete trials.offer;
    const access = desktopPlan(!!grant, trials, state);
    const plan = (billingFailed || grant === undefined) && access.plan === 'free' ? undefined : access.plan;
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
          billingSummary: await desktopBillingSummary(plan, trials.trial, state, url, import.meta.env.DEV),
          plan,
          planRules: plan ? planRules[plan === 'pro_trial' ? 'pro' : plan] : undefined,
          partnership: grant ? { plan: 'pro', expiresAt: grant.until } : null,
        },
      },
      { headers },
    );
  } catch (error) {
    diagnose(stage, error);
    return Response.json({ error: { code: 'auth_unavailable' } }, { status: 503, headers });
  }
};
