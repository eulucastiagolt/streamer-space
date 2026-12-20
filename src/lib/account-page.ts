import { partnerForAccount } from './partner-program';
import { referralParam } from './referral-link';
import { captureReferral, rememberReferral } from './referrals';
import type { AstroGlobal } from 'astro';
import { currentWebAccount } from './streamer-web-login';
import { getProfile } from './streamer-profile';

export async function loadAccountPage(Astro: Pick<AstroGlobal, 'cookies' | 'session' | 'url' | 'response'>, tab: 'perfil' | 'seguranca' | 'dispositivos' | 'afiliados' | 'parceiros' | 'faturamento') {
  Astro.response.headers.set('Cache-Control', 'private, no-store');
  Astro.response.headers.set('X-Robots-Tag', 'noindex');
  let account: Awaited<ReturnType<typeof currentWebAccount>> = null;
  let profile: Awaited<ReturnType<typeof getProfile>> | null = null;
  const error = Astro.url.searchParams.get('erro');
  let loginUnavailable = error === 'indisponivel' || (import.meta.env.DEV && error === 'neon-endpoint');
  try {
    account = await currentWebAccount(Astro.session);
  } catch {
    loginUnavailable = true;
  }

  const code = referralParam(Astro.url);
  if (code) await rememberReferral(Astro.cookies, Astro.url, code).catch(() => console.warn('[affiliates] Código indisponível'));
  if (account) {
    await captureReferral(Astro.cookies, account.id).catch(() => console.warn('[affiliates] Vínculo pendente'));
    try {
      profile = await getProfile(account.id, account.name);
    } catch {
      if (tab === 'perfil') Astro.response.status = 503;
    }
  }

  const partner = account?.emailVerified ? await partnerForAccount(account.id,!import.meta.env.DEV).catch(()=>undefined) : null;
  return { account, profile, loginUnavailable, partner };
}
