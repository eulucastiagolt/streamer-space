import { formError, formRedirect, formSessionError } from '../../../lib/form-response';
import type { APIRoute } from 'astro';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { notifyEmailEvent } from '../../../lib/email-notifications';
import { isAdmin } from '../../../lib/partnerships';
import {
  activateAgency, deleteAgency, changeAgencyMember, createAgency, currentAgency,
  renewAgencyInvite, updateAgency, validAgencyId,
} from '../../../lib/agencies';

export const prerender = false;

export const POST: APIRoute = async context => {
  const { request, session, site, url } = context;
  if (!sameWebOrigin(context)) return new Response(null, { status: 403 });
  const data = await request.formData().catch(() => null);
  if (!data) return new Response(null, { status: 400 });
  const action = data.get('action');
  const account = await currentWebAccount(session).catch(() => undefined);
  if (account === undefined) return formError(503);
  const authError = formSessionError(request, account, action === 'delete');
  if (authError) return authError;
  if (!account) return formError(401);
  const field = (name: string) => String(data.get(name) ?? '');
  if (action === 'activate') {
    try {
      const token = field('token');
      const ok = await activateAgency(token, account);
      if (ok) await notifyEmailEvent(url, 'agency.activated', account, token);
      return formRedirect(context, ok ? '/agencia/' : '/agencia/ativar/?erro=ativacao', ok ? undefined : 'Não foi possível ativar. Confira o convite e a conta Google.');
    } catch {
      return formRedirect(context, '/agencia/?erro=indisponivel', 'Não foi possível acessar a agência.');
    }
  }

  const memberAction = action === 'member-add' || action === 'member-remove';
  const asAdmin = field('scope') === 'admin';
  if (memberAction && !asAdmin) {
    try {
      const agency = await currentAgency(account);
      if (!agency) return new Response(null, { status: 403 });
      await changeAgencyMember(agency.id, field('email'), action === 'member-add' ? 'add' : 'remove', null);
      return formRedirect(context, '/agencia/?resultado=ok');
    } catch {
      return formRedirect(context, '/agencia/?resultado=erro', 'Não foi possível atualizar os associados.');
    }
  }

  const admin = account;
  if (!await isAdmin(admin) || !session) return formError(403);
  const id = field('id');
  if (action !== 'create' && !validAgencyId(id)) return new Response(null, { status: 400 });
  const base = '/admin/agencias/';
  const back = action === 'create' ? base + 'cadastro/?' : base + id + '/?';
  try {
    if (action === 'delete') {
      try {
        await deleteAgency(id, field('confirmation'), admin.id);
        return formRedirect(context, '/admin/agencias/?resultado=excluida');
      } catch {
        return formRedirect(context, back + 'resultado=erro-exclusao', 'Confira o e-mail de confirmação antes de excluir a agência.');
      }
    }
    const origin = import.meta.env.DEV ? url.origin : site!.origin;
    if (action === 'create' || action === 'invite') {
      const invite = action === 'create'
        ? await createAgency(data, origin, admin.id, import.meta.env.DEV)
        : await renewAgencyInvite(id, origin, admin.id, import.meta.env.DEV);
      session.set('agency-invite', { ...invite, owner: admin.id }, { ttl: 300 });
      if ('agencyId' in invite) return formRedirect(context, base + invite.agencyId + '/editar/?resultado=ok');
    } else if (action === 'update') {
      const invite = await updateAgency(id, data, origin, admin.id, import.meta.env.DEV);
      if (invite) session.set('agency-invite', { ...invite, owner: admin.id }, { ttl: 300 });
    } else if (memberAction) {
      await changeAgencyMember(id, field('email'), action === 'member-add' ? 'add' : 'remove', admin.id);
    } else return new Response(null, { status: 400 });
    return formRedirect(context, back + 'resultado=ok');
  } catch {
    return formRedirect(context, (action === 'update' ? base + id + '/editar/?' : back) + 'resultado=erro', 'Não foi possível salvar. Confira o e-mail e o limite de associados.');
  }
};
