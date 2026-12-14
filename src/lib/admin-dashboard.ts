import type { APIContext } from 'astro';
import { currentWebAccount } from './streamer-web-login';
import { isAdmin, overview } from './partnerships';

export async function loadAdminDashboard(context: Pick<APIContext, 'session' | 'response'>) {
  context.response.headers.set('Cache-Control', 'private, no-store');
  context.response.headers.set('X-Robots-Tag', 'noindex');
  const user = await currentWebAccount(context.session).catch(() => null);
  const allowed = await isAdmin(user);
  const data = user && allowed ? await overview(user).catch(() => null) : null;
  if (!data) context.response.status = allowed ? 503 : 403;
  return { user, allowed, data };
}
