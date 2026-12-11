import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { kickChatEvent } from './kick-provider';
import { kickDeliveryAccess, kickDeliveryStatus, kickRegistry, kickStore } from './kick-sources';

const eventIdPattern = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const replayWindow = 5 * 60_000;
const futureSkew = 30_000;
const messageLifetime = 2 * 60_000;
const maxBodySize = 64 * 1024;
const maxRecentIds = 5000;
const maxMessages = 250;
const batchSize = 50;
const keyLifetime = 5 * 60_000;
const keyRefreshInterval = 30_000;

type Message = { id: string; author: string; body: string };
type Delivery = { eventId: string; sentAt: number; receivedAt: number; sequence: number; message?: Message };
type Inbox = { sequence: number; deliveries: Delivery[] };
type InboxStore = Pick<ReturnType<typeof kickStore>, 'getWithMetadata' | 'setJSON'>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown, limit: number) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, limit).toWellFormed() : '';
}

function channelId(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : '';
}

export function kickResponse(status: number, payload?: unknown) {
  const headers = { 'Cache-Control': 'private, no-store' };
  return payload === undefined ? new Response(null, { status, headers }) : Response.json(payload, { status, headers });
}

export function kickError(status: number, code: string) {
  return kickResponse(status, { error: { code } });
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

export async function rawKickBody(request: Request, limit = maxBodySize) {
  if (!request.body || Number(request.headers.get('content-length')) > limit) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, bytes);
      bytes += value.byteLength;
      if (bytes > limit) {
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
    deliveries: inbox.deliveries.flatMap(delivery => {
      if (delivery.message && delivery.receivedAt > now - messageLifetime &&
        delivery.sequence > inbox.sequence - maxMessages) return [delivery];
      return delivery.sentAt >= now - replayWindow ? [{ ...delivery, message: undefined }] : [];
    }),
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

function createKickChat(publicKey = kickPublicKey()) {
  return {
    async receive(request: Request) {
      const eventId = request.headers.get('kick-event-message-id') ?? '';
      const timestamp = request.headers.get('kick-event-message-timestamp') ?? '';
      const signature = request.headers.get('kick-event-signature') ?? '';
      if (!eventIdPattern.test(eventId) || !timestampPattern.test(timestamp) || signature.length > 1024 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return kickResponse(401);
      const sentAt = Date.parse(timestamp);
      if (!Number.isFinite(sentAt) || sentAt > Date.now() + futureSkew) return kickResponse(401);

      try {
        const body = await rawKickBody(request);
        if (!body) return kickResponse(413);
        const signed = Buffer.concat([Buffer.from(eventId + '.' + timestamp + '.'), body]);
        const decoded = Buffer.from(signature, 'base64');
        if (!verify('sha256', signed, await publicKey(), decoded) &&
          !verify('sha256', signed, await publicKey(true), decoded)) return kickResponse(401);
        if (sentAt < Date.now() - replayWindow || request.headers.get('kick-event-type') !== kickChatEvent ||
          request.headers.get('kick-event-version') !== '1') return kickResponse(204);
        const subscription = request.headers.get('kick-event-subscription-id') ?? '';
        if (!eventIdPattern.test(subscription)) return kickResponse(400);

        let payload: Record<string, unknown>;
        try {
          payload = record(JSON.parse(body.toString('utf8')));
        } catch {
          return kickResponse(400);
        }
        const channel = channelId(record(payload.broadcaster).user_id);
        const sender = record(payload.sender);
        const message = {
          id: text(payload.message_id, 128),
          author: sender.is_anonymous === true ? 'Anônimo' : text(sender.username, 140),
          body: text(payload.content, 2000),
        };
        if (!channel || !message.id || !message.author || !message.body) return kickResponse(400);
        const status = kickDeliveryStatus((await kickRegistry())[channel], subscription);
        if (status === 'pending') return kickResponse(503);
        if (status === 'accepted') {
          await append(kickStore(), channel, eventId, sentAt, message);
        }
        return kickResponse(204);
      } catch {
        return kickResponse(503);
      }
    },

    async poll(request: Request, channel: string, owner: string) {
      const access = kickDeliveryAccess((await kickRegistry())[channel], owner);
      if (access === null) return kickError(404, 'source_not_found');
      if (!access) return kickError(409, 'source_inactive');
      const cursor = new URL(request.url).searchParams.get('cursor');
      const parsed = cursor?.match(/^([0-9a-f-]{36}):(\d{1,16})$/);
      const sequence = Number(parsed?.[2] ?? 0);
      if (cursor !== null && (!parsed || !Number.isSafeInteger(sequence))) return kickError(400, 'invalid_cursor');
      if (parsed && parsed[1] !== access.generation) return kickError(410, 'cursor_expired');

      const entry = await kickStore().getWithMetadata(channel, { type: 'json' });
      const inbox = activeInbox(entry?.data ?? { sequence: 0, deliveries: [] }, Date.now());
      const latestAccess = kickDeliveryAccess((await kickRegistry())[channel], owner);
      if (latestAccess === null) return kickError(404, 'source_not_found');
      if (!latestAccess || latestAccess.generation !== access.generation) return kickError(409, 'source_inactive');
      const available = inbox.deliveries.filter(delivery => delivery.message);
      const floor = (available[0]?.sequence ?? inbox.sequence + 1) - 1;
      if (parsed && (sequence > inbox.sequence || sequence < floor)) return kickError(410, 'cursor_expired');
      const deliveries = available.filter(delivery =>
        delivery.sentAt >= access.since && delivery.receivedAt >= access.since && delivery.sequence > sequence);
      const batch = deliveries.slice(0, batchSize);
      const next = deliveries.length > batchSize ? batch.at(-1)!.sequence : inbox.sequence;
      return kickResponse(200, {
        cursor: access.generation + ':' + next,
        events: batch.map(delivery => ({ eventId: delivery.eventId, ...delivery.message })),
      });
    },
  };
}

export const kickChat = createKickChat();
