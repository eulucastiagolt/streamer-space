import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';
import { isAdmin } from '../../../lib/partnerships';
import { recentLogin } from '../../../lib/recent-login';
import { campaignDestination, emailEvents, readEmailContent, renderEmail, type EmailEvent } from '../../../lib/email-content';
import { emailStudio, emailUuid, publishEmail, resetEmail, saveEmailTemplate } from '../../../lib/email-studio';
import { recoverCheckout } from '../../../lib/checkout-email';
import { createCampaign, sendCampaign } from '../../../lib/email-campaigns';
import { sendResendMail } from '../../../lib/resend-mail';
import { desktopOrigin, siteOrigin } from '../../../lib/desktop-origin';

export const prerender = false;

export const POST: APIRoute = async context => {
  const { request, url, session, redirect } = context;
  if (!sameWebOrigin(context)) return new Response(null, { status: 403 });
  const admin = await currentWebAccount(session).catch(() => null);
  if (!admin || !await isAdmin(admin)) return new Response(null, { status: 403 });
  if (!recentLogin(admin)) return redirect('/admin/confirmar/', 303);
  const data = await request.formData().catch(() => null);
  if (!data) return new Response(null, { status: 400 });
  const field = (name: string) => String(data.get(name) ?? '').trim();
  const action = field('action');
  const id = field('id');
  const idValid = emailUuid.test(id);
  const event = field('event') as EmailEvent;
  const kind = field('kind');
  const name = field('name');
  const back = (result: string, tab = 'templates', selected = idValid ? id : '') => {
    const params = new URLSearchParams({ aba: tab, resultado: result });
    if (selected) params.set('id', selected);
    return redirect('/admin/emails/?' + params, 303);
  };
  const campaign = action === 'campaign-create' || action === 'campaign-send';
  try {
    if (action === 'save' || action === 'test') {
      if ((kind !== 'transactional' && kind !== 'marketing') || (id && !idValid)) return back('invalid');
      const content = readEmailContent(data, kind);
      if (action === 'test') {
        const origin = import.meta.env.DEV ? url.origin : siteOrigin;
        const sample = kind === 'transactional' ? { agencyEmail: 'agencia@example.org' } : { unsubscribe: origin + '/emails/cancelar/' };
        const path = kind === 'transactional' ? '/agencia/ativar/' : campaignDestination(content.campaignPath).href.slice(siteOrigin.length);
        const rendered = renderEmail(content, origin + path, sample);
        return back(await sendResendMail('delivered@resend.dev', { ...rendered, subject: '[Teste] ' + rendered.subject }, 'studio-test/' + randomUUID()));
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
    return back('invalid', campaign ? 'campanhas' : 'templates');
  } catch {
    const tab = campaign ? 'campanhas' : action === 'recover' ? 'leads' :
      action === 'publish' || action === 'reset' ? 'eventos' : 'templates';
    return back('failed', tab);
  }
};
