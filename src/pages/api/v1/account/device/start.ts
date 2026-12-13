import type { APIRoute } from 'astro';
import { desktopOrigin, desktopNotFound } from '../../../../../lib/desktop-origin';
import { reply, startDevice } from '../../../../../lib/device';
import '../../../../../lib/local-env';

export const prerender = false;
export const POST: APIRoute = async context => {
  if (!desktopOrigin(context.url)) return desktopNotFound();
  try { return await startDevice(context.clientAddress); }
  catch { return reply(503); }
};
