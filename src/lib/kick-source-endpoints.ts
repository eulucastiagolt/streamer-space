import type { APIContext, APIRoute } from 'astro';
import { kickChat, kickError, kickIntegrationEvents, kickResponse, rawKickBody } from './kick-chat';
import { KickChannelUnavailable, kickChannelInput, resolveKickChannel } from './kick-provider';
import {
  addKickSource, changeKickSource, kickRegistry, kickSource, reconcileKickChannel, sourceIdPattern,
} from './kick-sources';
import { streamerAccount } from './streamer-account';

function accountRoute(handler: (context: APIContext, owner: string) => Promise<Response>): APIRoute {
  return async context => {
    let owner;
    try {
      owner = await streamerAccount(context.request);
    } catch {
      return kickError(503, 'auth_unavailable');
    }
    if (!owner) return kickError(401, 'authentication_required');
    try {
      return await handler(context, owner);
    } catch (error) {
      return error instanceof KickChannelUnavailable
        ? kickError(422, 'channel_unavailable') : kickError(503, 'service_unavailable');
    }
  };
}

async function readPayload(request: Request) {
  const body = await rawKickBody(request, 4096);
  if (!body) return;
  try {
    const data: unknown = JSON.parse(body.toString('utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch {
    return;
  }
}

export const listKickSources = accountRoute(async (_, owner) => {
  const sources = Object.entries(await kickRegistry()).flatMap(([id, channel]) => {
    const source = kickSource(id, channel, owner);
    return source ? [source] : [];
  });
  return kickResponse(200, { sources });
});

export const registerKickSource = accountRoute(async ({ request }, owner) => {
  const input = kickChannelInput((await readPayload(request))?.channel);
  if (!input) return kickError(400, 'invalid_channel');
  const { id, slug } = await resolveKickChannel(input);
  return kickResponse(200, await addKickSource(owner, id, slug));
});

export const setKickSource = accountRoute(async ({ request, params }, owner) => {
  const id = params.id ?? '';
  if (!sourceIdPattern.test(id)) return kickError(404, 'source_not_found');
  const active = (await readPayload(request))?.active;
  if (typeof active !== 'boolean') return kickError(400, 'invalid_state');
  if (!await changeKickSource(owner, id, active)) return kickError(404, 'source_not_found');
  const result = await reconcileKickChannel(id);
  if (result.failure === 'channel_unavailable' && active) return kickError(422, result.failure);
  if (result.failure) return kickError(503, 'kick_unavailable');
  const registry = await kickRegistry();
  const source = registry[id] && kickSource(id, registry[id], owner);
  if (!source) return kickError(404, 'source_not_found');
  return kickResponse(result.pending ? 202 : 200, source);
});

export const removeKickSource = accountRoute(async ({ params }, owner) => {
  const id = params.id ?? '';
  if (!sourceIdPattern.test(id) || !await changeKickSource(owner, id, null)) {
    return kickError(404, 'source_not_found');
  }
  const result = await reconcileKickChannel(id);
  if (result.failure) return kickError(503, 'kick_unavailable');
  return result.pending ? kickResponse(202, { status: 'removing' }) : kickResponse(204);
});

export const pollKickEvents = accountRoute(async ({ request, params }, owner) => {
  const id = params.id ?? '';
  if (!sourceIdPattern.test(id)) return kickError(404, 'source_not_found');
  return kickChat.poll(request, id, owner);
});

export const pollKickIntegration = accountRoute(({ request }, owner) => kickIntegrationEvents(request, owner));
