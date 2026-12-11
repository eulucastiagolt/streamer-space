import type { APIRoute } from 'astro';
import { streamerIdentity } from '../../../../lib/streamer-account';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const account = await streamerIdentity(request);
    if (!account) return Response.json({ error: { code: 'authentication_required' } }, { status: 401, headers });
    return Response.json({ account: { id: account.id, expiresAt: account.expiresAt } }, { headers });
  } catch {
    return Response.json({ error: { code: 'auth_unavailable' } }, { status: 503, headers });
  }
};
