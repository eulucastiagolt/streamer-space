import { randomInt, randomUUID } from 'node:crypto';
import type { APIRoute } from 'astro';
import { currentWebAccount } from '../../../lib/streamer-web-login';
import { protectedForm } from '../../../lib/privacy';
import { deviceAttemptAllowed, deviceDb, deviceHash } from '../../../lib/device-sessions';
import { campaignPattern, signupTrial } from '../../../lib/pro-trials';
import { campaignCheckout } from '../../../lib/campaign-checkout';
import { sendResendMail } from '../../../lib/resend-mail';
import { stripeBilling } from '../../../lib/billing';
import { getProfile } from '../../../lib/streamer-profile';

export const prerender = false;
export const POST: APIRoute = async (context) => {
  const { session, url } = context;
  const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
  const go = (Location: string) => new Response(null, { status: 303, headers: { ...headers, Location } });
  const fail = (status: number) => new Response(null, { status, headers });
  let back = '/conta/faturamento/?';
  try {
    const account = await currentWebAccount(session);
    if (!session || !account) return fail(401);
    const { id, email } = account;
    const form = await protectedForm(context, 'trial-' + id);
    if (!form) return fail(403);
    const action = form.get('action');
    const campaign = form.get('campaign') || '';
    if (campaign && !campaignPattern.test(campaign)) return fail(400);
    if (campaign) back += 'campanha=' + campaign + '&';
    if (!(await deviceAttemptAllowed('trial-form:' + id, 8))) return fail(429);
    const key = 'trial-email-' + id;
    if (action === 'send' && email) {
      if (!(await deviceAttemptAllowed('trial-send:' + id, 2))) return fail(429);
      const code = String(randomInt(10000000, 100000000));
      const text = 'Código do Streamer Space para confirmar seu e-mail em até 10 minutos · ' + code;
      if (
        (await sendResendMail(
          email,
          { subject: 'Confirme seu e-mail', text, html: '<p>' + text + '</p>' },
          randomUUID(),
        )) !== 'sent'
      )
        throw Error();
      session.set(key, deviceHash(email + ':' + code), { ttl: 600 });
      return go(back + 'teste=enviado');
    }
    if (action === 'verify' && email) {
      const code = form.get('code') || '';
      if (!/^\d{8}$/.test(code) || (await session.get(key)) !== deviceHash(email + ':' + code)) throw Error();
      session.delete(key);
      await getProfile(id, account.name);
      await deviceDb()`INSERT INTO ss_trial_verified VALUES(${id},${deviceHash(email)})
        ON CONFLICT(account_id) DO UPDATE SET email_hash=excluded.email_hash`;
      await signupTrial(id, url);
      return go(back + 'teste=verificado');
    }
    const plan = form.get('plan');
    const setup = form.get('setup') || undefined;
    if (
      !campaign ||
      (plan !== 'monthly' && plan !== 'annual') ||
      (action !== 'setup' && action !== 'confirm') ||
      (action === 'setup' && setup) ||
      (action === 'confirm' && (!setup || form.get('consent') !== 'yes')) ||
      stripeBilling(url, import.meta.env.DEV).prices[plan] !== form.get('price')
    )
      return fail(400);
    return go(await campaignCheckout(url, id, campaign, plan, setup));
  } catch {
    return go(back + 'teste=erro');
  }
};
