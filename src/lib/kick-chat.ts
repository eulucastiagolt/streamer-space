import { createHmac, createPublicKey, timingSafeEqual, verify, type KeyObject } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { isKickEventType, kickChatEvent, KickChannelUnavailable, resolveKickChannel, type KickEventType } from './kick-provider';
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
const maxInboxBytes = 2 * 1024 * 1024;
const maxRelayBytes = 256 * 1024;
const maxRelayEvents = 30;
const cursorLifetime = 10 * 60_000;
const longPollTime = 25_000;
const keyLifetime = 5 * 60_000;
const keyRefreshInterval = 30_000;

type Message = { id: string; author: string; body: string };
type KickEvent = { id: string; type: KickEventType; payload: Record<string, unknown> };
type Delivery = { eventId: string; sentAt: number; receivedAt: number; sequence: number; message?: Message; event?: KickEvent };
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
  let bytes = 0;
  const deliveries: Delivery[] = [];
  for (let index = inbox.deliveries.length - 1; index >= 0; index--) {
    const delivery = inbox.deliveries[index];
    const { event, message, ...receipt } = delivery;
    bytes += event ? Buffer.byteLength(JSON.stringify(event)) : 0;
    if ((event || message) && bytes <= maxInboxBytes && delivery.receivedAt > now - messageLifetime &&
      delivery.sequence > inbox.sequence - maxMessages) deliveries.push(delivery);
    else if (delivery.sentAt >= now - replayWindow) deliveries.push(receipt);
  }
  return { sequence: inbox.sequence, deliveries: deliveries.reverse() };
}

async function append(store: InboxStore, id: string, sentAt: number, event: KickEvent) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const entry = await store.getWithMetadata(id, { type: 'json' });
    if (entry && !entry.etag) throw new Error('Caixa de entrada sem ETag');
    const now = Date.now();
    if (sentAt < now - replayWindow) return;
    const inbox = activeInbox(entry?.data ?? { sequence: 0, deliveries: [] }, now);
    if (inbox.deliveries.some(delivery => delivery.eventId === event.id)) return;
    if (inbox.deliveries.length >= maxRecentIds) throw new Error('Caixa de entrada do Kick cheia');
    const sequence = inbox.sequence + 1;
    inbox.deliveries.push({ eventId: event.id, sentAt, receivedAt: now, sequence, event });
    if ((await store.setJSON(id, activeInbox({ sequence, deliveries: inbox.deliveries }, now),
      entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true })).modified) return;
  }
  throw new Error('Caixa de entrada do Kick concorrida');
}

function chatMessage(payload: Record<string, unknown>): Message {
  const sender = record(payload.sender);
  return {
    id: text(payload.message_id, 128),
    author: sender.is_anonymous === true ? 'Anônimo' : text(sender.username, 140),
    body: text(payload.content, 2000),
  };
}

async function readInbox(channel: string, previous?: { etag?: string; inbox: Inbox }) {
  const entry = await kickStore().getWithMetadata(channel, { type: 'json', etag: previous?.etag });
  const inbox = entry ? entry.data ?? previous?.inbox : undefined;
  return {
    etag: entry?.etag ?? (entry?.data === null ? previous?.etag : undefined),
    inbox: activeInbox(inbox ?? { sequence: 0, deliveries: [] }, Date.now()),
  };
}

function inboxFloor(inbox: Inbox) {
  return (inbox.deliveries.find(delivery => delivery.event || delivery.message)?.sequence ?? inbox.sequence + 1) - 1;
}

function cursorCodec(owner: string, channel: string, generation: string) {
  const secret = process.env.KICK_CLIENT_SECRET?.trim();
  if (!secret) throw new Error('Credenciais da Kick indisponíveis');
  const digest = (body: string) => createHmac('sha256', secret)
    .update(JSON.stringify(['kick-events-v1', owner, channel, generation, body])).digest();
  return {
    encode(sequence: number) {
      const body = sequence + '.' + Date.now();
      return body + '.' + digest(body).toString('base64url');
    },
    decode(cursor: string) {
      const parsed = /^(\d{1,16})\.(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(cursor);
      if (!parsed) return;
      const [, position, issued, signature] = parsed;
      const sequence = Number(position);
      const age = Date.now() - Number(issued);
      if (!Number.isSafeInteger(sequence) || age >= cursorLifetime || age < -futureSkew) return;
      const expected = digest(position + '.' + issued);
      if (timingSafeEqual(Buffer.from(signature, 'ascii'), Buffer.from(expected.toString('base64url'), 'ascii'))) return sequence;
    },
  };
}

async function waitForEvents(request: Request, channel: string, owner: string, slug: string, cursor: string | null) {
  const expires = performance.now() + longPollTime;
  const access = kickDeliveryAccess((await kickRegistry())[channel], owner);
  if (!access) return kickError(403, 'channel_forbidden');
  const codec = cursorCodec(owner, channel, access.generation);
  let sequence = cursor === null ? undefined : codec.decode(cursor);
  if (cursor !== null && sequence === undefined) return kickError(410, 'cursor_expired');

  const [first, stream] = await Promise.all([readInbox(channel), resolveKickChannel(slug)]);
  if (stream.id !== channel) return kickError(403, 'channel_forbidden');
  sequence ??= first.inbox.sequence;
  let current = first;
  for (;;) {
    const { inbox } = current;
    const latestAccess = kickDeliveryAccess((await kickRegistry())[channel], owner);
    if (!latestAccess) return kickError(403, 'channel_forbidden');
    if (latestAccess.generation !== access.generation || sequence < inboxFloor(inbox) || sequence > inbox.sequence) {
      return kickError(410, 'cursor_expired');
    }
    const batch: string[] = [];
    const { live, viewerCount } = stream;
    const base = JSON.stringify({ cursor: codec.encode(inbox.sequence), live, viewerCount, events: [] });
    let bytes = Buffer.byteLength(base);
    let next = inbox.sequence;
    for (const delivery of inbox.deliveries) {
      if (!delivery.event || delivery.sequence <= sequence || delivery.sentAt < access.since ||
        delivery.receivedAt < access.since) continue;
      const json = JSON.stringify(delivery.event);
      bytes += Buffer.byteLength(json) + (batch.length ? 1 : 0);
      if (batch.length === maxRelayEvents || bytes > maxRelayBytes) {
        next = delivery.sequence - 1;
        break;
      }
      batch.push(json);
    }
    const remaining = expires - performance.now();
    if (batch.length || remaining <= 0) {
      const header = JSON.stringify({ cursor: codec.encode(next), live, viewerCount });
      return new Response(header.slice(0, -1) + ',"events":[' + batch.join(',') + ']}', {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    sequence = inbox.sequence;
    await delay(Math.min(1500, remaining), undefined, { signal: request.signal });
    current = await readInbox(channel, current);
  }
}

export async function kickIntegrationEvents(request: Request, owner: string) {
  const query = new URL(request.url).searchParams;
  const slug = query.get('channel')?.trim().toLowerCase() ?? '';
  if (!/^[a-z0-9_][a-z0-9_-]{0,24}$/.test(slug)) return kickError(400, 'invalid_channel');
  const registry = await kickRegistry();
  const source = Object.entries(registry).find(([, channel]) => channel.slug === slug && kickDeliveryAccess(channel, owner));
  try {
    if (!source) {
      await resolveKickChannel(slug);
      return kickError(403, 'channel_forbidden');
    }
    return await waitForEvents(request, source[0], owner, slug, query.get('cursor'));
  } catch (error) {
    if (error instanceof KickChannelUnavailable) return kickError(404, 'channel_not_found');
    throw error;
  }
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
        const type = request.headers.get('kick-event-type');
        if (sentAt < Date.now() - replayWindow || !isKickEventType(type) ||
          request.headers.get('kick-event-version') !== '1') return kickResponse(204);
        const subscription = request.headers.get('kick-event-subscription-id') ?? '';
        if (!eventIdPattern.test(subscription)) return kickResponse(400);

        let payload: Record<string, unknown>;
        try {
          payload = record(JSON.parse(body.toString('utf8')));
        } catch {
          return kickResponse(400);
        }
        const broadcaster = record(payload.broadcaster);
        const channel = channelId(broadcaster.user_id);
        if (!channel) return kickResponse(400);
        const registered = (await kickRegistry())[channel];
        const status = kickDeliveryStatus(registered, type, subscription);
        if (status === 'pending') return kickResponse(503);
        if (status === 'accepted') {
          if (typeof broadcaster.channel_slug === 'string' &&
            broadcaster.channel_slug.toLowerCase() !== registered.slug) return kickResponse(204);
          payload.broadcaster = { ...broadcaster, channel_slug: registered.slug };
          if (type === kickChatEvent) {
            const message = chatMessage(payload);
            if (!message.id || !message.author || !message.body) return kickResponse(400);
            if (record(payload.sender).is_anonymous === true) {
              payload.sender = { is_anonymous: true, username: message.author };
            }
          }
          await append(kickStore(), channel, sentAt, { id: eventId, type, payload });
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

      const { inbox } = await readInbox(channel);
      const latestAccess = kickDeliveryAccess((await kickRegistry())[channel], owner);
      if (latestAccess === null) return kickError(404, 'source_not_found');
      if (!latestAccess || latestAccess.generation !== access.generation) return kickError(409, 'source_inactive');
      if (parsed && (sequence > inbox.sequence || sequence < inboxFloor(inbox))) return kickError(410, 'cursor_expired');
      const deliveries = inbox.deliveries.filter(delivery => (delivery.message || delivery.event?.type === kickChatEvent) &&
        delivery.sentAt >= access.since && delivery.receivedAt >= access.since && delivery.sequence > sequence);
      const batch = deliveries.slice(0, batchSize);
      const next = deliveries.length > batchSize ? batch.at(-1)!.sequence : inbox.sequence;
      return kickResponse(200, {
        cursor: access.generation + ':' + next,
        events: batch.map(delivery => ({ eventId: delivery.eventId, ...(delivery.message ?? chatMessage(delivery.event!.payload)) })),
      });
    },
  };
}

export const kickChat = createKickChat();
