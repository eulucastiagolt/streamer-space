import { randomUUID } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { KickChannelUnavailable, kickChatEvent, kickEventTypes, syncKickSubscriptions, type KickEventType, type KickSubscriptions } from './kick-provider';

export const sourceIdPattern = /^[1-9]\d{0,15}$/;
type Activation = { generation: string; since: number };
type Source = { activation: Activation | null; removed?: true };
type Failure = 'channel_unavailable' | 'kick_unavailable';
type Channel = {
  slug: string;
  sources: Record<string, Source>;
  subscription?: string;
  subscriptions?: KickSubscriptions;
  pending?: true;
  failure?: Failure;
  attemptedAt?: number;
  lease?: { id: string; expiresAt: number };
};
type Registry = Record<string, Channel>;
type Reconciliation = { pending?: true; failure?: Failure };

const registryKey = 'registry-v1';

export function kickStore() {
  return getStore({
    name: 'kick-chat',
    consistency: 'strong',
    fetch: (input, options) => fetch(input, { ...options, signal: AbortSignal.timeout(2000) }),
  });
}

async function storedRegistry(store: ReturnType<typeof kickStore>) {
  return store.getWithMetadata(registryKey, { type: 'json' });
}

export async function kickRegistry(): Promise<Registry> {
  return (await storedRegistry(kickStore()))?.data ?? {};
}

async function changeRegistry<T>(change: (registry: Registry) => { value: T; write?: true }): Promise<T> {
  const store = kickStore();
  for (let attempt = 0; attempt < 6; attempt++) {
    const saved = await storedRegistry(store);
    if (saved && !saved.etag) throw new Error('Registro Kick sem ETag');
    const registry: Registry = saved?.data ?? {};
    const { value, write } = change(registry);
    if (!write) return value;
    if ((await store.setJSON(registryKey, registry, saved ? { onlyIfMatch: saved.etag } : { onlyIfNew: true })).modified) {
      return value;
    }
  }
  throw new Error('Registro de fontes Kick concorrido');
}

function wanted(channel: Channel) {
  return Object.values(channel.sources).some(source => source.activation !== null);
}

function channelSubscriptions(channel: Channel): KickSubscriptions {
  return channel.subscriptions ?? (channel.subscription ? { [kickChatEvent]: channel.subscription } : {});
}

function needsSubscriptions(channel: Channel) {
  return wanted(channel) && !kickEventTypes.every(event => channel.subscriptions?.[event]);
}

export function kickSource(id: string, channel: Channel, owner: string) {
  const source = channel.sources[owner];
  if (!source || source.removed) return null;
  const status = !source.activation ? 'stopped' : channel.failure ? 'error' :
    channelSubscriptions(channel)[kickChatEvent] && !channel.pending ? 'active' : 'activating';
  return { id, channel: channel.slug, status, ...(status === 'error' && { error: channel.failure }) };
}

export function addKickSource(owner: string, id: string, slug: string) {
  return changeRegistry(registry => {
    const channel = registry[id] ??= { slug, sources: {} };
    const saved = channel.sources[owner];
    const write = !saved || saved.removed || channel.slug !== slug;
    channel.slug = slug;
    if (!saved || saved.removed) channel.sources[owner] = { activation: null };
    return { value: kickSource(id, channel, owner), write: write ? true : undefined };
  });
}

export function changeKickSource(owner: string, id: string, active: boolean | null) {
  return changeRegistry(registry => {
    const channel = registry[id];
    const source = channel?.sources[owner];
    if (!source || (source.removed && active !== null)) return { value: false };
    const before = wanted(channel);
    if (active) {
      source.activation ??= { generation: randomUUID(), since: Date.now() };
    } else {
      source.activation = null;
      if (active === null) source.removed = true;
    }
    if (wanted(channel) !== before || (active && needsSubscriptions(channel))) {
      channel.pending = true;
      delete channel.failure;
    }
    if (!channel.pending) prune(registry, id, channel);
    return { value: true, write: true };
  });
}

function prune(registry: Registry, id: string, channel: Channel) {
  for (const [owner, source] of Object.entries(channel.sources)) {
    if (source.removed) delete channel.sources[owner];
  }
  if (!Object.keys(channel.sources).length && !Object.keys(channelSubscriptions(channel)).length) delete registry[id];
}

export async function reconcileKickChannel(id: string): Promise<Reconciliation> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const lock = randomUUID();
    const claim = await changeRegistry<{ active: boolean; subscriptions: KickSubscriptions } | 'busy' | null>(registry => {
      const channel = registry[id];
      if (!channel || (!channel.pending && !needsSubscriptions(channel))) return { value: null };
      if (channel.lease && channel.lease.expiresAt > Date.now()) return { value: 'busy' as const };
      channel.lease = { id: lock, expiresAt: Date.now() + 45_000 };
      channel.attemptedAt = Date.now();
      return { value: { active: wanted(channel), subscriptions: channelSubscriptions(channel) }, write: true };
    });
    if (!claim) return {};
    if (claim === 'busy') return { pending: true };

    let subscriptions: KickSubscriptions | undefined;
    let failure: Failure | undefined;
    try {
      subscriptions = await syncKickSubscriptions(id, claim.active, claim.subscriptions);
    } catch (error) {
      failure = error instanceof KickChannelUnavailable ? 'channel_unavailable' : 'kick_unavailable';
    }
    const result = await changeRegistry(registry => {
      const channel = registry[id];
      if (channel?.lease?.id !== lock) return { value: { pending: true } as Reconciliation };
      delete channel.lease;
      const current = wanted(channel) === claim.active;
      if (!failure) {
        channel.subscriptions = subscriptions;
        delete channel.subscription;
      }
      channel.failure = current ? failure : undefined;
      channel.pending = failure || !current ? true : undefined;
      if (!channel.pending) prune(registry, id, channel);
      return { value: { pending: channel.pending, failure: channel.failure }, write: true };
    });
    if (!result.pending || result.failure) return result;
  }
  return { pending: true };
}

export async function retryKickChannels() {
  const now = Date.now();
  const pending = Object.entries(await kickRegistry())
    .filter(([, channel]) => (channel.pending || needsSubscriptions(channel)) && channel.failure !== 'channel_unavailable' &&
      (!channel.lease || channel.lease.expiresAt <= now))
    .sort(([, first], [, second]) => (first.attemptedAt ?? 0) - (second.attemptedAt ?? 0))
    .slice(0, 4);
  await Promise.all(pending.map(([id]) => reconcileKickChannel(id)));
}

export function kickDeliveryAccess(channel: Channel | undefined, owner: string) {
  const source = channel?.sources[owner];
  if (!source || source.removed) return null;
  return channelSubscriptions(channel)[kickChatEvent] && source.activation ? source.activation : false;
}

export function kickDeliveryStatus(channel: Channel | undefined, type: KickEventType, subscription: string) {
  if (!channel || !wanted(channel)) return 'ignored';
  const expected = channelSubscriptions(channel)[type];
  if (expected === subscription) return 'accepted';
  return !expected && channel.lease && channel.lease.expiresAt > Date.now() ? 'pending' : 'ignored';
}
