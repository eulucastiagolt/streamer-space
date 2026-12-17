import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { isAdmin } from '../../../lib/partnerships';
import { formError, formRedirect, formSessionError } from '../../../lib/form-response';
import { campaignDestination, emailEvents, readEmailContent, renderEmail, type EmailEvent } from '../../../lib/email-content';
import { emailStudio, emailUuid, manageEmailTemplate, publishEmail, resetEmail, saveEmailTemplate } from '../../../lib/email-studio';
import { recoverCheckout } from '../../../lib/checkout-email';
import { createCampaign, sendCampaign } from '../../../lib/email-campaigns';
import { sendResendMail } from '../../../lib/resend-mail';
import { adminEmailPath, type AdminEmailSection } from '../../../lib/admin-routes';
import { desktopOrigin, siteOrigin } from '../../../lib/desktop-origin';

export const prerender = false;

const testRecipient = z.string().trim().max(254).email();

export const POST: APIRoute = async context => {
  const { request, url, session } = context;
  if (!sameWebOrigin(context)) return new Response(null, { status: 403 });
  const admin = await currentWebAccount(session).catch(() => undefined);
  if (admin === undefined) return formError(503);
  const authError = formSessionError(request, admin);
  if (authError) return authError;
  if (!admin) return formError(401);
  if (!await isAdmin(admin)) return formError(403);
  const data = await request.formData().catch(() => null);
  if (!data) return new Response(null, { status: 400 });
  const field = (name: string) => String(data.get(name) ?? '').trim();
  const action = field('action');
  const confirmation = formSessionError(request, admin, action === 'campaign-send' || action === 'recover' || action === 'delete');
  if (confirmation) return confirmation;
  const id = field('id');
  const idValid = emailUuid.test(id);
  const event = field('event') as EmailEvent;
  const kind = field('kind');
  const name = field('name');
  const back = (result: string, section: AdminEmailSection = 'templates', selected = idValid ? id : '') => {

    const params = new URLSearchParams({ resultado: result });
    if (section === 'templates' && selected) params.set('id', selected);
    else if (section === 'templates' && kind === 'marketing') params.set('tipo', kind);
    const location = adminEmailPath(section) + '?' + params;
    if ((action === 'save' || action === 'test') && request.headers.get('Accept') === 'application/json') {
      return Response.json({ result, location }, { headers: { 'Cache-Control': 'no-store' } });
    }
    return formRedirect(context, location, result === 'invalid' || result === 'failed' ? 'Não foi possível concluir. Confira os dados e tente novamente.' : undefined);
  };
  const campaign = action === 'campaign-create' || action === 'campaign-send';
  const section = campaign ? 'campanhas' : action === 'recover' ? 'leads' :
    action === 'publish' || action === 'reset' ? 'eventos' : 'templates';
  try {
    if (action === 'rename' || action === 'duplicate' || action === 'delete') {
      const version = field('version');
      if (!idValid || !version || version.length > 64) return formError(400);
      if (action === 'delete' ? field('confirm') !== 'yes' : !name || name.length > 100) return formError(400);
      const template = await manageEmailTemplate(action, id, version, name);
      if (!template) return formError(409);
      return Response.json(template, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    if (action === 'save' || action === 'test') {
      if ((kind !== 'transactional' && kind !== 'marketing') || (id && !idValid)) return back('invalid');
      let content;
      try {
        content = readEmailContent(data, kind);
      } catch {
        return back('invalid');
      }
      if (action === 'test') {
        const recipients = data.getAll('testRecipient');
        const recipient = testRecipient.safeParse(recipients[0]);
        if (recipients.length !== 1 || !recipient.success) return back('invalid-recipient');
        const origin = import.meta.env.DEV ? url.origin : siteOrigin;
        const notification = Object.hasOwn(emailEvents, event) ? emailEvents[event] : undefined;
        const sample = kind === 'marketing' ? { unsubscribe: origin + '/emails/cancelar/' } :
          notification && 'path' in notification ? {} : { agencyEmail: 'agencia@example.org' };
        const path = kind === 'marketing' ? campaignDestination(content.campaignPath).href.slice(siteOrigin.length) :
          notification && 'path' in notification ? notification.path : '/agencia/ativar/';
        const rendered = renderEmail(content, origin + path, sample);
        return back(await sendResendMail(recipient.data, { ...rendered, subject: '[Teste] ' + rendered.subject }, 'studio-test/' + randomUUID()));
      }
      if (!name || name.length > 100) return back('invalid');
      return back('saved', 'templates', await saveEmailTemplate(name, kind, content, id || undefined));
    }
    if (action === 'publish' || action === 'reset') {
      if (!Object.hasOwn(emailEvents, event)) return back('invalid', 'eventos');
      if (action === 'publish' && idValid) await publishEmail(event, id);
      else if (action === 'reset') await resetEmail(event);
      else return back('invalid', 'eventos');
      return back('published', 'eventos', '');
    }
    if (action === 'recover' && /^[a-f0-9]{64}$/.test(field('account'))) {
      return back(await recoverCheckout(url, import.meta.env.DEV, field('account')), 'leads', '');
    }
    if (campaign && desktopOrigin(url) && idValid) {
      if (action === 'campaign-create') {
        const template = (await emailStudio()).templates.find(item => item.id === id);
        if (!template || !name || name.length > 100) return back('invalid', 'campanhas', '');
        await createCampaign(template, name);
        return back('draft', 'campanhas', '');
      }
      if (field('confirm') !== 'yes') return back('invalid', 'campanhas', '');
      await sendCampaign(id);
      return back('campaign-sent', 'campanhas', '');
    }
    return back('invalid', section);
  } catch {
    return back('failed', section);
  }
};
