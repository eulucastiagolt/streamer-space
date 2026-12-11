import { createHash, createPublicKey, timingSafeEqual, verify, type KeyObject } from 'node:crypto';
import { getStore, type Store } from '@netlify/blobs';

const eventType = 'chat.message.sent';
const eventIdPattern = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const tokenPattern = /^[a-f0-9]{64}$/;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const replayWindow = 5 * 60_000;
const futureSkew = 30_000;
const messageLifetime = 2 * 60_000;
const maxBodySize = 64 * 1024;
const maxRecentIds = 1000;
const batchSize = 50;
const keyLifetime = 5 * 60_000;
const keyRefreshInterval = 30_000;

type Message = { id: string; author: string; body: string };
type Delivery = { eventId: string; sentAt: number; receivedAt: number; sequence: number; message?: Message };
type Inbox = { sequence: number; deliveries: Delivery[] };
type InboxStore = Pick<Store, 'getWithMetadata' | 'setJSON'>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown, limit: number) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, limit).toWellFormed() : '';
}

function channelId(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : '';
}

function digest(token: string) {
  return createHash('sha256').update(token).digest();
}

function configuredChannels() {
  const raw = process.env.KICK_CHAT_CHANNELS;
  if (!raw) return new Map<string, Buffer>();
  const channels = new Map<string, Buffer>();
  const usedHashes = new Set<string>();
  const data = JSON.parse(raw) as unknown;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Configuração de canais Kick inválida');
  for (const [id, hash] of Object.entries(data)) {
    if (channelId(Number(id)) !== id || typeof hash !== 'string' || !tokenPattern.test(hash) || usedHashes.has(hash)) {
      throw new Error('Configuração de canais Kick inválida');
    }
    channels.set(id, Buffer.from(hash, 'hex'));
    usedHashes.add(hash);
  }
  return channels;
}

function inboxStore(): InboxStore {
  return getStore({
    name: 'kick-chat',
    consistency: 'strong',
    fetch: (input, options) => fetch(input, { ...options, signal: AbortSignal.timeout(2000) }),
  });
}

function response(status: number, payload?: unknown) {
  const headers = { 'Cache-Control': 'private, no-store' };
  return payload === undefined ? new Response(null, { status, headers }) : Response.json(payload, { status, headers });
}

function kickPublicKey() {
  let cached: { key: KeyObject; fetchedAt: number } | undefined;
  let pending: Promise<KeyObject> | undefined;
  return async (refresh = false) => {
    const now = Date.now();
    if (pending) return pending;
    if (cached && now - cached.fetchedAt < (refresh ? keyRefreshInterval : keyLifetime)) return cached.key;
    pending = (async () => {
      const result = await fetch('https://api.kick.com/public/v1/public-key', {
        redirect: 'error', signal: AbortSignal.timeout(2000),
      });
      if (!result.ok) throw new Error('Chave pública do Kick indisponível');
      const pem = record(record(await result.json()).data).public_key;
      if (typeof pem !== 'string') throw new Error('Chave pública do Kick inválida');
      const key = createPublicKey(pem);
      if (key.asymmetricKeyType !== 'rsa') throw new Error('Chave pública do Kick inválida');
      cached = { key, fetchedAt: Date.now() };
      return key;
    })().finally(() => { pending = undefined; });
    return pending;
  };
}

async function rawBody(request: Request) {
  if (!request.body || Number(request.headers.get('content-length')) > maxBodySize) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, bytes);
      bytes += value.byteLength;
      if (bytes > maxBodySize) {
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

function activeInbox(inbox: Inbox, now: number): Inbox {
  return {
    sequence: inbox.sequence,
    deliveries: inbox.deliveries.filter(delivery => delivery.sentAt >= now - replayWindow).map(delivery =>
      delivery.message && delivery.receivedAt <= now - messageLifetime ? { ...delivery, message: undefined } : delivery),
  };
}

async function append(store: InboxStore, id: string, eventId: string, sentAt: number, message: Message) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const entry = await store.getWithMetadata(id, { type: 'json' });
    if (entry && !entry.etag) throw new Error('Caixa de entrada sem ETag');
    const now = Date.now();
    if (sentAt < now - replayWindow) return;
    const inbox = activeInbox(entry?.data ?? { sequence: 0, deliveries: [] }, now);
    if (inbox.deliveries.some(delivery => delivery.eventId === eventId)) return;
    if (inbox.deliveries.length >= maxRecentIds) throw new Error('Caixa de entrada do Kick cheia');
    const sequence = inbox.sequence + 1;
    inbox.deliveries.push({ eventId, sentAt, receivedAt: now, sequence, message });
    if ((await store.setJSON(id, { sequence, deliveries: inbox.deliveries },
      entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true })).modified) return;
  }
  throw new Error('Caixa de entrada do Kick concorrida');
}

export function createKickChat(store = inboxStore, publicKey = kickPublicKey()) {
  return {
    async receive(request: Request) {
      const eventId = request.headers.get('kick-event-message-id') ?? '';
      const timestamp = request.headers.get('kick-event-message-timestamp') ?? '';
      const signature = request.headers.get('kick-event-signature') ?? '';
      if (!eventIdPattern.test(eventId) || !timestampPattern.test(timestamp) || signature.length > 1024 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return response(401);
      const sentAt = Date.parse(timestamp);
      if (!Number.isFinite(sentAt) || sentAt > Date.now() + futureSkew) return response(401);

      try {
        const body = await rawBody(request);
        if (!body) return response(413);
        const signed = Buffer.concat([Buffer.from(eventId + '.' + timestamp + '.'), body]);
        const decoded = Buffer.from(signature, 'base64');
        if (!verify('sha256', signed, await publicKey(), decoded) &&
          !verify('sha256', signed, await publicKey(true), decoded)) return response(401);
        if (sentAt < Date.now() - replayWindow || request.headers.get('kick-event-type') !== eventType ||
          request.headers.get('kick-event-version') !== '1') return response(204);

        let payload: Record<string, unknown>;
        try {
          payload = record(JSON.parse(body.toString('utf8')));
        } catch {
          return response(400);
        }
        const channel = channelId(record(payload.broadcaster).user_id);
        const sender = record(payload.sender);
        const message = {
          id: text(payload.message_id, 128),
          author: sender.is_anonymous === true ? 'Anônimo' : text(sender.username, 140),
          body: text(payload.content, 2000),
        };
        if (!channel || !message.id || !message.author || !message.body) return response(400);
        const channels = configuredChannels();
        if (!channels.size) return response(503);
        if (channels.has(channel)) await append(store(), channel, eventId, sentAt, message);
        return response(204);
      } catch {
        return response(503);
      }
    },

    async poll(request: Request, channel: string) {
      const token = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
      if (!token) return response(401);
      const after = new URL(request.url).searchParams.get('after');
      const cursor = Number(after);
      if (after !== null && (!/^\d+$/.test(after) || !Number.isSafeInteger(cursor))) return response(400);
      try {
        const hash = configuredChannels().get(channel);
        if (!hash || !timingSafeEqual(hash, digest(token))) return response(403);
        const entry = await store().getWithMetadata(channel, { type: 'json' });
        const inbox = activeInbox(entry?.data ?? { sequence: 0, deliveries: [] }, Date.now());
        if (cursor > inbox.sequence) return response(409);
        const deliveries = inbox.deliveries.filter(delivery => delivery.sequence > cursor && delivery.message);
        const batch = deliveries.slice(0, batchSize);
        return response(200, {
          cursor: deliveries.length > batchSize ? batch.at(-1)!.sequence : inbox.sequence,
          events: batch.map(delivery => ({ eventId: delivery.eventId, ...delivery.message })),
        });
      } catch {
        return response(503);
      }
    },
  };
}

export const kickChat = createKickChat();
