import { signupTrial } from './pro-trials.ts';
import { googlePhoto } from './google-photo.ts';
import './local-env';
import { captureReferral, referralCookie } from './referrals.ts';
import { desktopUserCode } from './device-user-code';
import { desktopOrigin } from './desktop-origin';
import { emailNotificationsAvailable, notifyEmailEvent } from './email-notifications';
import type { APIContext, APIRoute } from 'astro';
import { accountId, webAccountIssuer } from './streamer-account';
import { confirmationPath, loginReturn } from './login-return';
import { webSessionMaxAge } from './web-session';

const key = 'neon-google-session';
const pending = 'neon-google-challenge';
const challengeLifetimeSeconds = 600;
const verifierName = 'neon_auth_session_verifier';
const cookieName = '__Secure-neon-auth.session_token';
type WebLogin = { cookie: string; origin: string; base: string; issuer: string; authenticatedAt?: number; expiresAt?: number };
type LoginChallenge = WebLogin & { returnTo?: string; returnToTab?: boolean; admin?: boolean; privacyStaff?: boolean; section?: 'perfil' | 'seguranca' | 'dispositivos' | 'afiliados' | 'faturamento'; desktop?: boolean; userCode?: string; agency?: boolean; invite?: string; until: number };

function originOf({ site, url }: APIContext) {
  return import.meta.env.DEV ? url.origin : site?.origin;
}

export function sameWebOrigin(context: APIContext) {
  return context.request.headers.get('origin') === originOf(context);
}

function validEndpoint(value?: string) {
  if (!value || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
}

export function localLoginHint(url: URL) {
  if (!import.meta.env.DEV) return '';
  const invalid = [
    !validEndpoint(process.env.NEON_AUTH_BASE_URL?.trim()) && 'NEON_AUTH_BASE_URL',
    !validEndpoint(webAccountIssuer()) && (process.env.STREAMER_WEB_AUTH_ISSUER?.trim() ? 'STREAMER_WEB_AUTH_ISSUER' : 'STREAMER_AUTH_ISSUER'),
  ].filter(Boolean);
  if (invalid.length) {
    return `Configure ${invalid.join(' e ')} com URLs HTTPS em .env.local e reinicie o servidor de desenvolvimento.`;
  }
  if (url.searchParams.get('erro') === 'neon-endpoint') {
    return 'O Neon não encontrou o servidor de autenticação. Confira se a branch ainda existe e se a URL do Neon Auth em .env.local está atualizada.';
  }
  return 'Não foi possível acessar o Neon Auth. Tente novamente em instantes.';
}

function config() {
  const base = process.env.NEON_AUTH_BASE_URL?.trim().replace(/\/+$/, '');
  const issuer = webAccountIssuer();
  if (!base || !issuer || !validEndpoint(base) || !validEndpoint(issuer)) {
    throw new Error('Neon Auth indisponível');
  }
  return { base, issuer };
}

function go(query = '', location = '/conta/perfil/' + query) {
  return new Response(null, { status: 303, headers: {
    Location: location, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
  } });
}

function neon(origin: string, path: string, body?: object, cookie = '') {
  return fetch(config().base + '/' + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(7500),
    headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', 'x-neon-auth-middleware': 'true' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function sessionCookie(response: Response) {
  return response.headers.getSetCookie().find(value => value.startsWith(cookieName + '='))?.split(';')[0];
}

function desktopReturn(code?: string) {
  return '/conta/desktop/' + (code ? '?user_code=' + encodeURIComponent(code) : '');
}

function loginFailure(destination: string, reason: string) {
  return go('', destination + (destination.includes('?') ? '&' : '?') + 'erro=' + reason);
}

export const login: APIRoute = async context => {
  if (!sameWebOrigin(context)) return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  const { session } = context;
  const origin = originOf(context);
  if (!session || !origin) return go('?erro=indisponivel');
  let destination = '/conta/perfil/';
  try {
    const form = await context.request.formData().catch(() => null);
    const returnTo = loginReturn(form?.get('returnTo'));
    const returnToTab = !!returnTo && form?.get('returnToTab') === 'yes';
    const requested = form?.get('section');
    const section = requested === 'seguranca' || requested === 'afiliados' || requested === 'dispositivos' || requested === 'faturamento' ? requested : 'perfil';
    const agency = form?.get('agency') === 'yes';
    const desktop = desktopOrigin(context.url) && !agency && form?.get('desktop') === 'yes';
    const userCode = desktop ? desktopUserCode(form?.get('user_code')) : undefined;
    if (desktop) destination = desktopReturn(userCode);
    else if (returnTo) destination = confirmationPath(returnTo, returnToTab);
    const token = String(form?.get('invite') ?? '');
    const invite = agency && /^[a-f0-9]{64}$/.test(token) ? token : undefined;
    const { base, issuer } = config();
    const response = await neon(origin, 'sign-in/social', {
      provider: 'google', callbackURL: origin + '/api/auth/callback',
      errorCallbackURL: origin + (returnTo ? '/api/auth/callback?error=login' : (desktop ? desktopReturn() : destination) + '?erro=login'),
    });
    if (!response.ok) {
      if (import.meta.env.DEV) console.warn('[Neon Auth] sign-in/social HTTP', response.status, origin);
      if (import.meta.env.DEV && response.status === 404) {
        const failure = await response.json().catch(() => null);
        if (failure?.cause?.error === 'endpoint not found') return loginFailure(destination, 'neon-endpoint');
      }
      return loginFailure(destination, 'indisponivel');
    }
    const target = new URL((await response.json()).url);
    if (target.origin !== 'https://accounts.google.com' && target.origin !== new URL(base).origin) {
      return loginFailure(destination, 'login');
    }
    // Neon used both spellings during its OAuth cookie migration.
    const challenge = response.headers.getSetCookie()
      .map(value => value.split(';')[0])
      .find(value => /^__Secure-neon-auth\.session_chall[ea]nge=.+/.test(value));
    if (!challenge) {
      if (import.meta.env.DEV) console.warn('[Neon Auth] Resposta sem cookie de desafio OAuth.');
      return loginFailure(destination, 'indisponivel');
    }
    session.set(pending, { returnTo, returnToTab, admin: form?.get("admin") === "yes", section, privacyStaff: form?.get("privacyStaff") === "yes", desktop, userCode, agency, invite, base, issuer, origin, cookie: challenge, until: Date.now() + challengeLifetimeSeconds * 1000 } satisfies LoginChallenge, { ttl: challengeLifetimeSeconds });
    return go('', target.href);
  } catch {
    return loginFailure(destination, 'indisponivel');
  }
};

export const callback: APIRoute = async ({ session, url, cookies }) => {
  if (!session) return go('?erro=login');
  const verifier = url.searchParams.get(verifierName);
  let destination = '/conta/perfil/';
  try {
    const transaction = await session.get(pending) as LoginChallenge | undefined;
    if (transaction?.desktop && desktopOrigin(url) && transaction.origin === url.origin) destination = desktopReturn(transaction.userCode);
    else if (transaction?.returnTo) destination = confirmationPath(transaction.returnTo, transaction.returnToTab);
    const loginError = () => loginFailure(destination, 'login');
    if (!verifier || verifier.length > 4096 || url.searchParams.has('error') ||
        !transaction || transaction.until <= Date.now() || transaction.origin !== url.origin || transaction.base !== config().base ||
        transaction.issuer !== config().issuer) return loginError();
    session.delete(pending);
    const query = new URLSearchParams({ [verifierName]: verifier });
    const response = await neon(transaction.origin, 'get-session?' + query, undefined, transaction.cookie);
    const cookie = sessionCookie(response);
    if (!response.ok || !cookie) return loginError();
    await session.regenerate();
    const { section, desktop, agency, invite, base, issuer, origin } = transaction;
    const authenticatedAt = Date.now();
    session.set(key, { authenticatedAt, base, issuer, origin, cookie } satisfies WebLogin, { ttl: webSessionMaxAge });
    const welcome = emailNotificationsAvailable(url);
    if (welcome || cookies?.has(referralCookie) || process.env.STREAMER_ACCOUNTS_DATABASE_URL) {
      const exchanged = await response.json().catch(() => null);
      const identity = exchanged?.user ? exchanged : await neon(origin, 'get-session', undefined, cookie)
        .then(result => result.ok ? result.json() : null).catch(() => null);
      const user = identity?.user;
      const createdAt = typeof user?.createdAt === 'string' ? Date.parse(user.createdAt) : NaN;
      const startedAt = transaction.until - challengeLifetimeSeconds * 1000;
      if (cookies?.has(referralCookie) && typeof user?.id === 'string' && user.id && user.id === identity.session?.userId) {
        await captureReferral(cookies, accountId(issuer, user.id)).catch(() => console.warn('[affiliates] Vínculo pendente'));
      }
      if (createdAt >= startedAt && user?.emailVerified === true && typeof user.id === 'string' && user.id && user.id === identity.session?.userId && Date.parse(identity.session.expiresAt) > Date.now()) {
        await signupTrial(accountId(issuer,user.id),url).catch(() => console.warn('[trial] Verificação pendente'));
      }
      if (welcome && typeof user?.id === 'string' && user.id && user.id === identity.session?.userId &&
          typeof user.email === 'string' && user.emailVerified === true &&
          createdAt >= startedAt && createdAt <= authenticatedAt) {
        await notifyEmailEvent(url, 'account.welcome', user, accountId(issuer, user.id));
      }
    }
    if (transaction.returnTo && !desktop) {
      return go('', transaction.returnToTab ? destination + '&concluido=1' : transaction.returnTo);
    }
    if (transaction.privacyStaff) return go('', '/admin/privacidade/');
    if (transaction.admin) return go('', '/admin/');
    if (desktop && desktopOrigin(url)) return go('', destination);
    if (agency) return go('', invite ? '/agencia/ativar/#' + invite : '/agencia/');
    return go('', '/conta/' + (section ?? 'perfil') + '/?sessao=iniciada');
  } catch {
    return loginFailure(destination, 'indisponivel');
  }
};

export async function currentWebAccount(session: APIContext['session']) {
  const login = await session?.get(key) as WebLogin | undefined;
  if (!login || login.base !== config().base || login.issuer !== config().issuer) return null;
  const response = await neon(login.origin, 'get-session', undefined, login.cookie);
  if (response.status === 401) return null;
  if (!response.ok) throw new Error('Sessão indisponível');
  const data = await response.json();
  const user = data?.user;
  const expiresAt = Date.parse(data?.session?.expiresAt);
  if (!user?.id || user.id !== data.session?.userId || !(expiresAt > Date.now())) return null;
  const cookie = sessionCookie(response) ?? login.cookie;
  if (expiresAt !== login.expiresAt || cookie !== login.cookie) {
    session?.set(key, { ...login, cookie, expiresAt }, { ttl: webSessionMaxAge });
  }
  return {
    authenticatedAt: login.authenticatedAt,
    id: accountId(login.issuer, user.id), name: user.name === user.email ? undefined : user.name,
    email: user.email, emailVerified: user.emailVerified === true, photo: googlePhoto(user.image),
  };
}

export const logout: APIRoute = async context => {
  if (!sameWebOrigin(context)) return new Response(null, { status: 403 });
  try {
    const login = await context.session?.get(key) as WebLogin | undefined;
    if (login && login.base === config().base) {
      const response = await neon(login.origin, 'sign-out', {}, login.cookie);
      if (!response.ok) return go('?erro=indisponivel');
    }
    return go();
  } catch {
    return go('?erro=indisponivel');
  } finally {
    context.session?.destroy();
  }
};
