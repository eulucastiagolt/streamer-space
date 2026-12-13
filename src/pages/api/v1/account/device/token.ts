import type { APIRoute } from 'astro';
import { desktopOrigin, desktopNotFound } from '../../../../../lib/desktop-origin';
import { pollDevice, reply } from '../../../../../lib/device';
import '../../../../../lib/local-env';

export const prerender = false;
export const POST: APIRoute = async context => {
  if (!desktopOrigin(context.url)) return desktopNotFound();
  const { request } = context;
  if (Number(request.headers.get('content-length')) > 1024) return reply(400);
  const data = await request.json().catch(() => null);
  try { return await pollDevice(context.clientAddress, data?.deviceCode); }
  catch { return reply(503); }
};
