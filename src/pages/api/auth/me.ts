import type { APIRoute } from 'astro';
import { currentWebAccount } from '../../../lib/streamer-web-login';

export const prerender = false;

export const GET: APIRoute = async ({ session }) => {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const account = await currentWebAccount(session);
    return Response.json({ authenticated: !!account }, { headers });
  } catch {
    return Response.json({ error: 'session_unavailable' }, { status: 503, headers });
  }
};
