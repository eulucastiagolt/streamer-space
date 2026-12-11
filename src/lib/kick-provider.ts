export const kickChatEvent = 'chat.message.sent';
export const kickEventTypes = [
  kickChatEvent, 'channel.followed', 'channel.subscription.new',
  'channel.subscription.renewal', 'channel.subscription.gifts', 'kicks.gifted',
] as const;
export type KickEventType = typeof kickEventTypes[number];
export type KickSubscriptions = Partial<Record<KickEventType, string>>;

export function isKickEventType(type: unknown): type is KickEventType {
  return kickEventTypes.some(event => event === type);
}
const api = 'https://api.kick.com/public/v1/';
const subscriptionPath = 'events/subscriptions';
const slugPattern = /^[a-z0-9_][a-z0-9_-]{0,24}$/;
const subscriptionPattern = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
let cachedToken: { client: string; secret: string; token: string; expiresAt: number } | undefined;
let tokenRequest: Promise<string> | undefined;

export class KickChannelUnavailable extends Error {}

export function kickChannelInput(input: unknown) {
  if (typeof input !== 'string' || input.length > 200) return;
  let slug = input.trim().toLowerCase().replace(/^@/, '');
  if (!slugPattern.test(slug)) {
    const link = URL.parse(slug.startsWith('kick.com/') || slug.startsWith('www.kick.com/') ? 'https://' + slug : slug);
    if (!link || link.protocol !== 'https:' || !['kick.com', 'www.kick.com'].includes(link.host) ||
      link.username || link.password) return;
    slug = link.pathname.slice(1).replace(/\/$/, '');
  }
  if (slugPattern.test(slug)) return slug;
}

async function appToken() {
  const client = process.env.KICK_CLIENT_ID?.trim();
  const secret = process.env.KICK_CLIENT_SECRET?.trim();
  if (!client || !secret) throw new Error('Credenciais da Kick indisponíveis');
  if (cachedToken?.client === client && cachedToken.secret === secret && cachedToken.expiresAt > Date.now()) {
    return cachedToken.token;
  }
  tokenRequest ??= (async () => {
    const response = await fetch('https://id.kick.com/oauth/token', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3500),
      body: new URLSearchParams({ client_id: client, client_secret: secret, grant_type: 'client_credentials' }),
    });
    if (!response.ok) throw new Error('Autenticação da Kick indisponível');
    const data = await response.json();
    if (typeof data.access_token !== 'string' || !data.access_token) throw new Error('Token da Kick inválido');
    cachedToken = { client, secret, token: data.access_token,
      expiresAt: Date.now() + Math.max(0, (Number(data.expires_in) - 60) * 1000) };
    return data.access_token as string;
  })().finally(() => { tokenRequest = undefined; });
  return tokenRequest;
}

async function kickRequest(path: string, options: RequestInit = {}) {
  const token = await appToken();
  const response = await fetch(api + path, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(3500),
    headers: { Authorization: 'Bearer ' + token, ...options.headers },
  });
  if (response.status === 401 && cachedToken?.token === token) cachedToken = undefined;
  return response;
}

export async function resolveKickChannel(slug: string) {
  const response = await kickRequest('channels?slug=' + encodeURIComponent(slug));
  if (response.status === 404) throw new KickChannelUnavailable();
  if (!response.ok) throw new Error('Consulta de canais da Kick indisponível');
  const { data } = await response.json();
  if (!Array.isArray(data)) throw new Error('Resposta de canais da Kick inválida');
  const channel = data.find(item => item?.slug?.toLowerCase() === slug);
  const id = channel?.broadcaster_user_id;
  if (!Number.isSafeInteger(id) || id <= 0) throw new KickChannelUnavailable();
  const live = channel.stream?.is_live === true;
  const viewers = channel.stream?.viewer_count;
  return { id: String(id), slug, live, viewerCount: live && Number.isSafeInteger(viewers) && viewers >= 0 ? viewers as number : null };
}

async function findSubscriptions(id: string): Promise<KickSubscriptions> {
  const response = await kickRequest(subscriptionPath + '?broadcaster_user_id=' + id);
  if (!response.ok) throw new Error('Consulta de inscrições da Kick indisponível');
  const { data } = await response.json();
  if (!Array.isArray(data)) throw new Error('Resposta de inscrições da Kick inválida');
  return Object.fromEntries(data.filter(item => item?.broadcaster_user_id === Number(id) &&
    isKickEventType(item.event) && item.method === 'webhook' && item.version === 1 &&
    typeof item.id === 'string' && subscriptionPattern.test(item.id)).map(item => [item.event, item.id]));
}

export async function syncKickSubscriptions(id: string, active: boolean, known: KickSubscriptions) {
  const existing = await findSubscriptions(id);
  if (!active) {
    const subscriptions = new Set([...Object.values(existing), ...Object.values(known)]);
    if (subscriptions.size) {
      const query = new URLSearchParams([...subscriptions].map(subscription => ['id', subscription]));
      const response = await kickRequest(subscriptionPath + '?' + query, { method: 'DELETE' });
      if (![204, 404].includes(response.status)) throw new Error('Remoção das inscrições da Kick indisponível');
    }
    return;
  }

  const missing = kickEventTypes.filter(event => !existing[event]);
  if (!missing.length) return existing;
  const response = await kickRequest(subscriptionPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ broadcaster_user_id: Number(id), method: 'webhook',
      events: missing.map(name => ({ name, version: 1 })) }),
  });
  if (response.ok) {
    const { data } = await response.json();
    if (!Array.isArray(data)) throw new Error('Resposta de criação da Kick inválida');
    for (const item of data) {
      if (isKickEventType(item?.name) && missing.includes(item.name) && item.version === 1 && !item.error &&
        typeof item.subscription_id === 'string' && subscriptionPattern.test(item.subscription_id)) {
        existing[item.name] = item.subscription_id;
      }
    }
    if (kickEventTypes.every(event => existing[event])) return existing;
  } else if (![400, 403, 404, 409, 422].includes(response.status)) {
    throw new Error('Criação das inscrições da Kick indisponível');
  }

  const current = await findSubscriptions(id);
  if (kickEventTypes.every(event => current[event])) return current;
  throw new KickChannelUnavailable();
}
