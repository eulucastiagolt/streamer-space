import { recentLogin } from '../../../lib/recent-login';
import type { APIRoute } from 'astro';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { change, isAdmin } from '../../../lib/partnerships';
import { adminPath, type AdminSection } from '../../../lib/admin-routes';

export const prerender = false;
export const POST: APIRoute = async context => {
  if (!sameWebOrigin(context)) return new Response(null, { status: 403 });
  const user = await currentWebAccount(context.session).catch(() => null);
  if (!user) return new Response('Entre novamente na sua conta.', { status: 401 });
  const form = await context.request.formData().catch(() => null);
  if (!form) return new Response(null, { status: 400 });
  const redeem = form.get('action') === 'redeem';
  if (!redeem && !await isAdmin(user)) return new Response(null, { status: 403 });
  if (!redeem && !recentLogin(user)) return context.redirect('/admin/confirmar/', 303);
  const sections = new Map<string, AdminSection>([
    ['benefit','beneficios'],['partner','parceiros'],['editPartner','parceiros'],['coupon','cupons'],
    ['invite','convites'],['grant','beneficiarios'],['revoke','beneficiarios'],
    ['disable', form.get('section') === 'convites' ? 'convites' : 'cupons'],
  ]);
  const section = sections.get(String(form.get('action'))) ?? 'resumo';
  const back = (result: string) => redeem
    ? '/conta/faturamento/?beneficio=' + result
    : adminPath(section, { acao: result });
  try {
    const { secret } = await change(user, form);
    if (secret) context.session!.set('partnerInvite', { owner: user.id, secret }, { ttl: 300 });
    return context.redirect(back('ok'), 303);
  } catch {
    return context.redirect(back('erro'), 303);
  }
};
