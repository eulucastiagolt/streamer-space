import type { APIRoute } from 'astro';
import { billingAvailable, stripeBilling } from '../../../lib/billing';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { isAdmin } from '../../../lib/partnerships';
import { protectedForm } from '../../../lib/privacy';
import { formError, formRedirect, formSessionError } from '../../../lib/form-response';
import { savePromotion, updatePromotion, InvalidPromotion } from '../../../lib/stripe-promotions';

export const prerender = false;

export const POST: APIRoute = async context => {
  const { request, session, url } = context;
  const dev = import.meta.env.DEV;
  if (!billingAvailable(url, dev)) return formError(404);
  if (!sameWebOrigin(context)) return formError(403);
  const user = await currentWebAccount(session).catch(() => null);
  const authError = formSessionError(request, user);
  if (authError) return authError;
  if (!user || !await isAdmin(user)) return formError(403);
  const form = await protectedForm(context, 'subscription-coupons-' + user.id);
  if (!form) return formError(403);
  const action = form.get('action');
  if (action !== 'link' && action !== 'create' && action !== 'edit' && action !== 'disable' && action !== 'rename' && action !== 'archive') return formError(400);
  try {
    const stripe = stripeBilling(url, dev);
    if (action === 'create' || action === 'edit' || action === 'link') await savePromotion(stripe, form, action);
    else await updatePromotion(stripe, form.get('id'), action, form.get('name') ?? '');
    if (action === 'link') return formRedirect(context, '/admin/parceiros/' + form.get('partner') + '/editar/?assinatura=ok');
    return formRedirect(context, '/admin/cupons/?assinatura=ok');
  } catch (error) {
    if (action === 'link') return formRedirect(context, '/admin/cupons/?assinatura=erro', 'Não foi possível vincular. Atualize a página e confira se o cupom continua disponível.');
    const back = action === 'create' ? '/admin/cupons/cadastro/' : '/admin/cupons/';
    return formRedirect(context, back + '?assinatura=erro', error instanceof InvalidPromotion
      ? 'Confira o código e informe um limite maior que o total já resgatado ou deixe em branco.'
      : 'Não foi possível concluir a operação no Stripe. Atualize a lista e confira o estado do código antes de tentar novamente.');
  }
};
