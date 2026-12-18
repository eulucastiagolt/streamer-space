import type { APIRoute } from 'astro';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { formError, formRedirect, formSessionError } from '../../../lib/form-response';
import { isAdmin } from '../../../lib/partnerships';
import { deviceDb } from '../../../lib/device-sessions';
import { readBody } from '../../../lib/request-body';
import { parseSettings } from '../../../lib/site-seo';

export const prerender = false;
export const POST: APIRoute = async context => {
  const {request,session} = context;
  if (!sameWebOrigin(context)) return formError(403);
  try {
    const user = await currentWebAccount(session);
    const error = formSessionError(request,user);
    if (error) return error;
    if (!user?.emailVerified || !await isAdmin(user)) return formError(403);
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded') return formError(415);
    const body = await readBody(request, 196608);
    if (!body) return formError(413,'Reduza o tamanho dos arquivos.');
    const form = new URLSearchParams(body);
    const token = await session?.get('seo-'+user.id);
    if (!token || token!==form.get('csrf')) return formError(419,'Atualize a página e tente novamente.');
    const settings = parseSettings(form);
    if (typeof settings==='string') return formError(422,settings);
    const rows = await deviceDb()`UPDATE ss_site_seo SET settings=${JSON.stringify(settings)}::jsonb,
      updated_by=${user.id},updated_at=now(),revision=revision+1
      WHERE singleton AND revision::text=${form.get('revision')} RETURNING revision`;
    if (!rows.length) return formError(409,'Outra alteração foi salva. Recarregue a página antes de editar.');
    return formRedirect(context,'/admin/seo/?salvo=1');
  } catch { return formError(503,'Não foi possível salvar. Tente novamente.'); }
};
