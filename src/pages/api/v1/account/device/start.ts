import type { APIRoute } from 'astro';
import { localDesktop, desktopNotFound } from '../../../../../lib/local-desktop';
import { reply, startDevice } from '../../../../../lib/device';
import '../../../../../lib/local-env';

export const prerender = false;
export const POST: APIRoute = async context => {
  if (!localDesktop(context.url)) return desktopNotFound();
  try { return await startDevice(context.clientAddress); }
  catch { return reply(503); }
};
