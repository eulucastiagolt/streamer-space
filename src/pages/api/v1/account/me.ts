import type { APIRoute } from 'astro';
import { streamerIdentity } from '../../../../lib/streamer-account';
import { benefit } from '../../../../lib/partnerships';
import { readProfile } from '../../../../lib/streamer-profile';
import { accountPlan } from '../../../../lib/account-plan';
import '../../../../lib/local-env';
import { localDesktop } from '../../../../lib/local-desktop';

export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const account = await streamerIdentity(request);
    if (!account) return Response.json({ error: { code: 'authentication_required' } }, { status: 401, headers });
    if (!localDesktop(url)) {
      const grant = await benefit(account.id);
      return Response.json({ account: { id: account.id, expiresAt: account.expiresAt,
        partnership: grant ? { plan: 'pro', expiresAt: grant.until } : null } }, { headers });
    }
    const [profile, grant] = await Promise.all([
      readProfile(account.id).catch(() => undefined),
      process.env.STREAMER_BENEFITS_DATABASE_URL ? benefit(account.id).catch(() => undefined) : undefined,
    ]);
    const plan = await accountPlan(account.id, grant, url, import.meta.env.DEV);
    return Response.json({ account: { id: account.id, expiresAt: account.expiresAt,
      name: profile?.display_name || undefined, plan,
      partnership: grant ? { plan: 'pro', expiresAt: grant.until } : null } }, { headers });
  } catch {
    return Response.json({ error: { code: 'auth_unavailable' } }, { status: 503, headers });
  }
};
