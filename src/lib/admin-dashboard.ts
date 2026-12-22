import type { AstroGlobal } from 'astro';
import { currentWebAccount } from './streamer-web-login';
import { isAdmin, overview } from './partnerships';
import { formToken } from './privacy';

export async function loadAdminDashboard(context: Pick<AstroGlobal, 'session' | 'response'>, section?: string) {
  context.response.headers.set('Cache-Control', 'private, no-store');
  context.response.headers.set('X-Robots-Tag', 'noindex');
  const user = await currentWebAccount(context.session).catch(() => null);
  const allowed = await isAdmin(user);
  const data = user && allowed ? await overview(user).catch((error: unknown) => {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
    const diagnostic = typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code) ? code : 'unknown';
    console.error('[admin-dashboard] overview_failed code=' + diagnostic);
    return null;
  }) : null;
  if (!data) context.response.status = allowed ? 503 : 403;
  const promotionCsrf = user && data && (section === 'cupons' || section === 'parceiros')
    ? await formToken(context.session, 'subscription-coupons-' + user.id) : undefined;
  return { user, allowed, data, promotionCsrf };
}
