import type { AstroGlobal } from 'astro';
import { currentWebAccount } from './streamer-web-login';
import { getProfile } from './streamer-profile';

export async function loadAccountPage(Astro: Pick<AstroGlobal, 'session' | 'url' | 'response'>, tab: 'perfil' | 'seguranca' | 'dispositivos' | 'faturamento') {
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

  if (account) {
    try {
      profile = await getProfile(account.id, account.name);
    } catch {
      if (tab === 'perfil') Astro.response.status = 503;
    }
  }

  return { account, profile, loginUnavailable };
}
