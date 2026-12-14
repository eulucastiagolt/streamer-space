import { recentLogin } from '../../../lib/recent-login';
import type { APIRoute } from 'astro';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { isAdmin } from '../../../lib/partnerships';
import {
  activateAgency, deleteAgency, changeAgencyMember, createAgency, currentAgency,
  renewAgencyInvite, updateAgency, validAgencyId,
} from '../../../lib/agencies';

export const prerender = false;

export const POST: APIRoute = async context => {
  const { request, session, site, url, redirect } = context;
  if (!sameWebOrigin(context)) return new Response(null, { status: 403 });
  const data = await request.formData().catch(() => null);
  if (!data) return new Response(null, { status: 400 });
  const action = data.get('action');
  const field = (name: string) => String(data.get(name) ?? '');
  if (action === 'activate') {
    try {
      const ok = await activateAgency(field('token'), await currentWebAccount(session));
      return redirect(ok ? '/agencia/' : '/agencia/ativar/?erro=ativacao', 303);
    } catch {
      return redirect('/agencia/?erro=indisponivel', 303);
    }
  }

  const memberAction = action === 'member-add' || action === 'member-remove';
  const asAdmin = field('scope') === 'admin';
  if (memberAction && !asAdmin) {
    try {
      const agency = await currentAgency(await currentWebAccount(session));
      if (!agency) return new Response(null, { status: 403 });
      await changeAgencyMember(agency.id, field('email'), action === 'member-add' ? 'add' : 'remove', null);
      return redirect('/agencia/?resultado=ok', 303);
    } catch {
      return redirect('/agencia/?resultado=erro', 303);
    }
  }

  const admin = await currentWebAccount(session).catch(() => null);
  if (!admin || !await isAdmin(admin) || !session) return new Response(null, { status: 403 });
  if (!recentLogin(admin)) return context.redirect('/admin/confirmar/', 303);
  const id = field('id');
  if (action !== 'create' && !validAgencyId(id)) return new Response(null, { status: 400 });
  const base = '/admin/agencias/';
  const back = action === 'create' ? base + 'cadastro/?' : base + id + '/?';
  try {
    if (action === 'delete') {
      try {
        await deleteAgency(id, field('confirmation'), admin.id);
        return redirect('/admin/agencias/?resultado=excluida', 303);
      } catch {
        return redirect(back + 'resultado=erro-exclusao', 303);
      }
    }
    const origin = import.meta.env.DEV ? url.origin : site!.origin;
    if (action === 'create' || action === 'invite') {
      const invite = action === 'create'
        ? await createAgency(data, origin, admin.id, import.meta.env.DEV)
        : await renewAgencyInvite(id, origin, admin.id, import.meta.env.DEV);
      session.set('agency-invite', { ...invite, owner: admin.id }, { ttl: 300 });
      if ('agencyId' in invite) return redirect(base + invite.agencyId + '/editar/?resultado=ok', 303);
    } else if (action === 'update') {
      const invite = await updateAgency(id, data, origin, admin.id, import.meta.env.DEV);
      if (invite) session.set('agency-invite', { ...invite, owner: admin.id }, { ttl: 300 });
    } else if (memberAction) {
      await changeAgencyMember(id, field('email'), action === 'member-add' ? 'add' : 'remove', admin.id);
    } else return new Response(null, { status: 400 });
    return redirect(back + 'resultado=ok', 303);
  } catch {
    return redirect((action === 'update' ? base + id + '/editar/?' : back) + 'resultado=erro', 303);
  }
};
