import { createHash, randomBytes } from 'node:crypto';
import type { APIContext, APIRoute } from 'astro';
import { verifyStreamerToken } from './streamer-account';

const transactionKey = 'streamer-web-login';
const accountKey = 'streamer-web-account';
const accountPath = '/conta/';
const maxSessionAge = 8 * 60 * 60_000;

type Transaction = { state: string; nonce: string; verifier: string; expiresAt: number };
type Account = {
  id: string;
  expiresAt: number;
  name?: string;
  email?: string;
  emailVerified?: boolean;
  provider?: string;
};

function authConfig({ site, url }: APIContext) {
  const issuer = process.env.STREAMER_AUTH_ISSUER?.trim();
  const audience = process.env.STREAMER_AUTH_AUDIENCE?.trim();
  const clientId = process.env.STREAMER_AUTH_WEB_CLIENT_ID?.trim();
  const secret = process.env.STREAMER_AUTH_WEB_CLIENT_SECRET?.trim();
  if (!issuer || !audience || !clientId || !secret || new URL(issuer).protocol !== 'https:') return null;
  const origin = import.meta.env.DEV ? url.origin : site?.origin;
  if (!origin) return null;
  return { authorize: new URL('/authorize', issuer), token: new URL('/oauth/token', issuer),
    audience, clientId, secret, callback: new URL('/api/auth/callback', origin).href };
}

function go(location: string | URL) {
  return new Response(null, { status: 303, headers: {
    Location: String(location), 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
  } });
}

export const login: APIRoute = async context => {
  const session = context.session;
  try {
    const config = authConfig(context);
    if (!config || !session) return go(accountPath + '?erro=indisponivel');
    const transaction: Transaction = {
      state: randomBytes(32).toString('base64url'),
      nonce: randomBytes(32).toString('base64url'),
      verifier: randomBytes(48).toString('base64url'),
      expiresAt: Date.now() + 10 * 60_000,
    };
    session.set(transactionKey, transaction, { ttl: 600 });
    config.authorize.search = new URLSearchParams({
      response_type: 'code', client_id: config.clientId, redirect_uri: config.callback,
      audience: config.audience, scope: 'openid profile email', prompt: 'login', state: transaction.state, nonce: transaction.nonce,
      code_challenge: createHash('sha256').update(transaction.verifier).digest('base64url'),
      code_challenge_method: 'S256',
    }).toString();
    if (context.url.searchParams.get('modo') === 'cadastro') {
      config.authorize.searchParams.set('screen_hint', 'signup');
    }
    return go(config.authorize);
  } catch {
    return go(accountPath + '?erro=indisponivel');
  }
};

export const callback: APIRoute = async context => {
  const { session, url } = context;
  try {
    const config = authConfig(context);
    if (!config || !session) return go(accountPath + '?erro=indisponivel');
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const transaction = await session.get(transactionKey) as Transaction | undefined;
    if (!transaction || transaction.expiresAt < Date.now() || state !== transaction.state) {
      return go(accountPath + '?erro=login');
    }
    session.delete(transactionKey);
    if (!code || code.length > 4096 || url.searchParams.has('error')) return go(accountPath + '?erro=login');
    const response = await fetch(config.token, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7500),
      body: new URLSearchParams({
        grant_type: 'authorization_code', client_id: config.clientId, client_secret: config.secret,
        code, redirect_uri: config.callback, code_verifier: transaction.verifier,
      }),
    });
    if (!response.ok) return go(accountPath + '?erro=login');
    const { access_token: accessToken, id_token: idToken } = await response.json();
    if (typeof accessToken !== 'string' || typeof idToken !== 'string') return go(accountPath + '?erro=login');
    const [access, identity] = await Promise.all([
      verifyStreamerToken(accessToken),
      verifyStreamerToken(idToken, { clientId: config.clientId, nonce: transaction.nonce }),
    ]);
    if (!identity || !access || identity.id !== access.id) return go(accountPath + '?erro=login');
    await session.regenerate();
    const expiresAt = Math.min(access.expiresAt, identity.expiresAt, Date.now() + maxSessionAge);
    session.set(accountKey, {
      id: access.id, name: identity.name?.toLowerCase() === identity.email?.toLowerCase() ? undefined : identity.name,
      email: identity.email, emailVerified: identity.emailVerified, provider: identity.provider,
      expiresAt,
    } satisfies Account, { ttl: Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000)) });
    return go(accountPath + '?sessao=iniciada');
  } catch {
    return go(accountPath + '?erro=indisponivel');
  }
};

export async function currentWebAccount(session: APIContext['session']) {
  const account = await session?.get(accountKey) as Account | undefined;
  if (!account || account.expiresAt <= Date.now()) return null;
  return account;
}

export const logout: APIRoute = context => {
  if (!sameWebOrigin(context)) return new Response(null, { status: 403 });
  context.session?.destroy();
  return go(accountPath);
};

export function sameWebOrigin({ request, site, url }: APIContext) {
  const origin = import.meta.env.DEV ? url.origin : site?.origin;
  return !!origin && request.headers.get('origin') === origin;
}

export async function sendPasswordReset(context: APIContext, email: string) {
  const config = authConfig(context);
  if (!config) throw new Error('Redefinição de senha indisponível');
  const response = await fetch(new URL('/dbconnections/change_password', config.token), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(7500),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: config.clientId,
      email,
      connection: process.env.STREAMER_AUTH_DATABASE_CONNECTION?.trim() || 'Username-Password-Authentication',
    }),
  });
  return response.status;
}
