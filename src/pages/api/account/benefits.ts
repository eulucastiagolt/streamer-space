import { notifyEmailEvent } from '../../../lib/email-notifications';
import { formError, formRedirect, formSessionError } from '../../../lib/form-response';
import type { APIRoute } from 'astro';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { change, isAdmin } from '../../../lib/partnerships';
import { adminPath, type AdminSection } from '../../../lib/admin-routes';

export const prerender = false;
export const POST: APIRoute = async context => {
  if (!sameWebOrigin(context)) return new Response(null, { status: 403 });
  const user = await currentWebAccount(context.session).catch(() => undefined);
  if (user === undefined) return formError(503);
  const authError = formSessionError(context.request, user);
  if (authError) return authError;
  if (!user) return formError(401);
  const form = await context.request.formData().catch(() => null);
  if (!form) return new Response(null, { status: 400 });
  const redeem = form.get('action') === 'redeem';
  if (!redeem && !await isAdmin(user)) return new Response(null, { status: 403 });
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
    const { secret, id } = await change(user, form);
    if (redeem) await notifyEmailEvent(context.url, 'benefit.redeemed', user, id);
    if (secret) context.session!.set('partnerInvite', { owner: user.id, secret }, { ttl: 300 });
    return formRedirect(context, back('ok'));
  } catch {
    return formRedirect(context, back('erro'), 'Não foi possível concluir. Confira os dados e tente novamente.');
  }
};
