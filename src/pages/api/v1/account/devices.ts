import type { APIRoute } from 'astro';
import { listDeviceSessions } from '../../../../lib/device-sessions';
import { streamerIdentity } from '../../../../lib/streamer-account';
import '../../../../lib/local-env';

export const prerender = false;
export const GET: APIRoute = async ({ request }) => {
  const headers = { 'Cache-Control': 'private, no-store' };
  const unauthorized = () => Response.json({ error: { code: 'authentication_required' } }, { status: 401, headers });
  try {
    const account = await streamerIdentity(request);
    if (!account || !('sessionId' in account)) return unauthorized();
    const sessions = await listDeviceSessions(account.id);
    const devices = sessions.map(({ id, device_name }) => ({
      name: device_name?.trim() || 'Streamer Space Desktop', current: id === account.sessionId,
    }));
    if (!devices.some(device => device.current)) return unauthorized();
    return Response.json({ devices }, { headers });
  } catch {
    return Response.json({ error: { code: 'devices_unavailable' } }, { status: 503, headers });
  }
};
