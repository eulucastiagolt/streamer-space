import { readLive } from '../../../../lib/tiktok-live';
import { planRules } from '../../../../lib/plan-rules';
import type { APIRoute } from 'astro';
import { streamerIdentity } from '../../../../lib/streamer-account';
import { benefit } from '../../../../lib/partnerships';
import { readProfile } from '../../../../lib/streamer-profile';
import { desktopProfile } from '../../../../lib/desktop-profile';
import { accountPlan } from '../../../../lib/account-plan';
import '../../../../lib/local-env';

export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const account = await streamerIdentity(request);
    if (!account) return Response.json({ error: { code: 'authentication_required' } }, { status: 401, headers });
    const [profile, grant, tiktokLive, identity] = await Promise.all([
      readProfile(account.id).catch(() => undefined),
      benefit(account.id).catch(() => undefined),
      readLive(account.id).catch(() => undefined),
      desktopProfile(account.id).catch(() => null),
    ]);
    const plan = await accountPlan(account.id, grant, url, import.meta.env.DEV);
    return Response.json({ account: { id: account.id, expiresAt: account.expiresAt,
      tiktokLive, photo: identity?.photo,
      email: identity?.email ?? null, createdAt: identity?.createdAt ?? null,
      name: profile?.display_name || undefined, plan: plan ?? undefined,
      planRules: plan ? planRules[plan] : undefined,
      partnership: grant ? { plan: 'pro', expiresAt: grant.until } : null } }, { headers });
  } catch {
    return Response.json({ error: { code: 'auth_unavailable' } }, { status: 503, headers });
  }
};
