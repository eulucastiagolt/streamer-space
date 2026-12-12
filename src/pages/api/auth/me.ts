import type { APIRoute } from 'astro';
import { currentWebAccount } from '../../../lib/streamer-web-login';

import { getProfile } from '../../../lib/streamer-profile';

export const prerender = false;

export const GET: APIRoute = async ({ session }) => {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const account = await currentWebAccount(session);
    if (!account) return Response.json({ authenticated: false }, { headers });
    const profile = await getProfile(account.id, account.name).catch(() => null);
    const name = profile?.display_name || account.name || 'Minha conta';
    return Response.json({ authenticated: true, name, email: account.email, photo: account.photo }, { headers });
  } catch {
    return Response.json({ error: 'session_unavailable' }, { status: 503, headers });
  }
};
