import type { APIRoute } from 'astro';
import { desktopOrigin, desktopNotFound } from '../../../../../lib/desktop-origin';
import { refreshDevice, reply } from '../../../../../lib/device';
import '../../../../../lib/local-env';

export const prerender = false;
export const POST: APIRoute = async ({ request, url }) => {
  if (!desktopOrigin(url)) return desktopNotFound();
  if (Number(request.headers.get('content-length')) > 1024) return reply(401);
  const data = await request.json().catch(() => null);
  try { return await refreshDevice(data?.refreshToken); }
  catch { return reply(503); }
};
