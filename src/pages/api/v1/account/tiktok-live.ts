import type { APIRoute } from 'astro';
import { streamerIdentity } from '../../../../lib/streamer-account';
import { saveLive } from '../../../../lib/save-live';
import '../../../../lib/local-env';

export const prerender = false;
export const PUT: APIRoute = async ({ request, url }) => {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const account = await streamerIdentity(request);
    if (!account || !('sessionId' in account))
      return Response.json({ error: { code: 'authentication_required' } }, { status: 401, headers });
    const data = await request.json().catch(() => null);
    const { body, status } = await saveLive(account.id, url, data?.username, data?.revision, data?.confirmEarningsReset);
    return Response.json(body, { headers, status });
  } catch {
    return Response.json({ error: { code: 'live_unavailable' } }, { status: 503, headers });
  }
};
