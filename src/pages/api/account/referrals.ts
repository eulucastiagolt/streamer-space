import type { APIRoute } from 'astro';
import { currentWebAccount } from '../../../lib/streamer-web-login';
import { protectedForm } from '../../../lib/privacy';
import { linkReferral, redeemDays } from '../../../lib/referrals';
import { deviceDb } from '../../../lib/device-sessions';
import { isAdmin, benefit } from '../../../lib/partnerships';
import { formError, formRedirect, formSessionError, sessionForm } from '../../../lib/form-response';
import { billing, billingAvailable } from '../../../lib/billing';

export const prerender = false;
export const POST: APIRoute = async context => {
  const user = await currentWebAccount(context.session);
  const authError = formSessionError(context.request, user);
  if (authError) return authError;
  if (!user?.emailVerified) return new Response(null, { status: 403 });
  const form = await protectedForm(context, 'referral-' + user.id);
  if (!form && sessionForm(context.request)) return formError(419, 'Recarregue a página para atualizar o formulário.');
  if (!form) return new Response('Sessão inválida. Recarregue a página.', { status: 403 });
  const action = form.get('action');
  const admin = action === 'start' || action === 'stop';
  const back = admin ? '/admin/afiliados/' : action === 'link' ? '/conta/faturamento/' : '/conta/afiliados/';
  const finish = (result: string) => formRedirect(context, back + '?indicacao=' + result,
    admin && result === 'erro' ? 'Não foi possível alterar a campanha. Confira os dados e tente novamente.' : undefined);
  try {
    if (admin) {
      if (!await isAdmin(user)) return new Response(null, { status: 403 });
      const sql = deviceDb();
      if (action === 'stop') {
        const rows = await sql`UPDATE ss_referral_campaigns SET stopped_at=now()
          WHERE stopped_at IS NULL AND id::text=${form.get('id')} RETURNING id`;
        return finish(rows.length ? 'ok' : 'erro');
      }
      const name = form.get('name')?.trim();
      const days = Number(form.get('days'));
      if (!name || name.length > 80 || !Number.isInteger(days) || days < 1 || days > 365) return finish('erro');
      await sql`INSERT INTO ss_referral_campaigns(name,days) VALUES (${name},${days})`;
      return finish('ok');
    }
    const state = billingAvailable(context.url, import.meta.env.DEV)
      ? await billing(context.url, import.meta.env.DEV, user.id).status() : null;
    if (action === 'link') {
      if (state?.previouslyPaid || state?.open || state?.blocked) return finish('bloqueado');
      return finish(await linkReferral(user.id, form.get('code') ?? '', true) ? 'ok' : 'invalido');
    }
    if (action === 'redeem') {
      if (!state || state.active || state.blocked || state.open || await benefit(user.id)) return finish('aguarde');
      return finish(await redeemDays(user.id) ? 'ok' : 'erro');
    }
  } catch { return finish('erro'); }
  return new Response(null, { status: 400 });
};
