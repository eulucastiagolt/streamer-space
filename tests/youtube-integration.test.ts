import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { neon } from '@neondatabase/serverless';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import youtubeEdge from '../netlify/edge-functions/youtube-stream.ts';
import { issueDesktopToken } from '../src/lib/desktop-jwt.ts';
import { accountId } from '../src/lib/streamer-account.ts';
import { GET as getConfig } from '../src/pages/api/v1/integrations/multichat/config';
import { youtubeIntegration } from '../src/lib/youtube-integration';
import { reserveYoutubeRequest } from '../src/lib/youtube-limits';

test('public config, authenticated YouTube streaming and shared limits', async () => {
  const database = process.env.STREAMER_ACCOUNTS_DATABASE_URL;
  assert.ok(database, 'Run against an isolated Neon test branch');
  const sql = neon(database);
  const originalFetch = globalThis.fetch;
  const issuer = 'https://auth.example.test/';
  const audience = 'https://streamer.example.test/api';
  const key = 'test-private-key';
  const video = randomBytes(8).toString('base64url');
  const anotherVideo = randomBytes(8).toString('base64url');

  Object.assign(process.env, {
    STREAMER_AUTH_ISSUER: issuer,
    STREAMER_AUTH_AUDIENCE: audience,
    STREAMER_AUTH_JWKS_URL: issuer + 'jwks.json',
    STREAMER_SPACE_OFFICIAL_YOUTUBE_API_KEY: key,
    STREAMER_SPACE_OFFICIAL_TWITCH_CLIENT_ID: 'twitch123',
    STREAMER_SPACE_OFFICIAL_SPOTIFY_CLIENT_ID: 'a'.repeat(32),
  });

  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'test' };
  const subject = randomBytes(12).toString('hex');
  const desktopKey = randomBytes(32);
  process.env.STREAMER_DEVICE_JWT_SECRET = desktopKey.toString('hex');
  const sid = crypto.randomUUID();
  const desktopToken = await issueDesktopToken(accountId(issuer, subject), desktopKey, sid);
  const sign = (expiration: string | number) => new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', kid: 'test' }).setIssuer(issuer).setAudience(audience)
    .setSubject(subject).setExpirationTime(expiration).sign(privateKey);
  const token = await sign('5 minutes');
  const expiredToken = await sign(1);
  const batch = { nextPageToken: 'resume=1', items: [{ id: 'item' }], offlineAt: '2030-01-01T00:00:00Z' };
  const providerError = (status: number, reason: string, details: { reason: string }[] = []) => Response.json({
    error: { code: status, status: 'PERMISSION_DENIED', message: key, errors: [{ reason }], details },
  }, { status });

  let lookups = 0;
  let streams = 0;
  let upstreamAborted = 0;
  globalThis.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.href === issuer + 'jwks.json') return Response.json({ keys: [jwk] });
    if (url.hostname !== 'youtube.googleapis.com') return originalFetch(input, options);
    assert.equal(new Headers(options?.headers).get('X-Goog-Api-Key'), key);
    assert.equal(new Headers(options?.headers).get('Authorization'), null);
    assert.ok(!url.href.includes(key));
    if (url.pathname.endsWith('/videos')) {
      lookups++;
      assert.equal(url.searchParams.get('part'), 'snippet,liveStreamingDetails');
      assert.equal(url.searchParams.size, 2);
      return Response.json({ kind: 'youtube#videoListResponse', items: [{
        id: url.searchParams.get('id'),
        snippet: { title: 'Live', channelTitle: 'Canal' },
        liveStreamingDetails: { activeLiveChatId: 'chat', concurrentViewers: '42' },
      }] });
    }

    streams++;
    assert.equal(url.pathname, '/youtube/v3/liveChat/messages/stream');
    const params = Object.fromEntries(url.searchParams);
    const { pageToken, ...fixed } = params;
    assert.deepEqual(fixed, { liveChatId: 'chat', alt: 'json', part: 'id,snippet,authorDetails',
      profileImageSize: '32', maxResults: '200' });
    if (pageToken === 'quota') return providerError(403, 'quotaExceeded');
    if (pageToken === 'badkey') return providerError(400, 'badRequest',
      [{ reason: 'API_KEY_INVALID' }]);
    if (pageToken === 'ended') return providerError(403, 'liveChatEnded');

    const wire = new TextEncoder().encode(JSON.stringify([batch]));
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(wire);
        if (pageToken === batch.nextPageToken) {
          controller.close();
        } else {
          options?.signal?.addEventListener('abort', () => {
            upstreamAborted++;
            controller.error(options.signal?.reason);
          }, { once: true });
        }
      },
    }));
  };
  const api = (operation: 'videos' | 'stream', query: string, bearer?: string, signal?: AbortSignal) =>
    youtubeIntegration(new Request('https://streamer.example.test/' + operation + '?' + query,
      { headers: bearer ? { Authorization: 'Bearer ' + bearer } : {}, signal }), operation);
  const start = 'videoId=' + video + '&liveChatId=chat';
  const meta = 'videoId=' + video + '&id=' + video;

  try {
    const config = await getConfig({} as never);
    assert.deepEqual(await config.json(), {
      youtube: true, twitchClientId: 'twitch123', spotifyClientId: null, googleTtsFree: false, googleTtsExtendedLocales: true,
    });
    process.env.STREAMER_SPACE_OFFICIAL_TWITCH_CLIENT_ID = 'wrong-id';
    assert.deepEqual(await (await getConfig({} as never)).json(), {
      youtube: true, twitchClientId: null, spotifyClientId: null, googleTtsFree: false, googleTtsExtendedLocales: true,
    });
    for (const bearer of [undefined, expiredToken]) {
      const metaError = await api('videos', meta, bearer);
      assert.equal(metaError.status, 401);
      assert.equal(metaError.headers.get('Cache-Control'), 'no-store');
      assert.equal((await metaError.json()).error.status, 'UNAUTHENTICATED');
      assert.equal((await api('stream', start, bearer)).status, 401);
    }
    assert.equal((await api('videos', meta + '&id=' + video, token)).status, 400);
    assert.equal((await api('stream', start + '&pageToken=' + 'x'.repeat(4097), token)).status, 400);
    assert.equal(lookups, 0);

    const metadata = await api('videos', meta + '&part=wrong', token);
    assert.equal(metadata.status, 200);
    assert.equal((await metadata.json()).items[0].liveStreamingDetails.concurrentViewers, '42');
    assert.equal((await api('stream', 'videoId=' + video + '&liveChatId=other', token)).status, 404);
    assert.equal(lookups, 1);
    assert.equal(streams, 0);

    for (const [resume, code, reason] of [
      ['quota', 403, 'quotaExceeded'], ['badkey', 503, 'youtubeCredentialsUnavailable'], ['ended', 403, 'liveChatEnded'],
    ] as const) {
      const response = await api('stream', start + '&pageToken=' + resume, token);
      assert.equal(response.status, code);
      const body = await response.text();
      assert.equal(JSON.parse(body).error.errors[0].reason, reason);
      assert.ok(!body.includes(key));
    }
    const disconnected = new AbortController();
    const first = await api('stream', start, token, disconnected.signal);
    const second = await api('stream', start, token);
    const denied = await api('stream', start, token);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(denied.status, 429);
    const reader = first.body!.getReader();
    const chunk = await reader.read();
    assert.deepEqual(JSON.parse(new TextDecoder().decode(chunk.value)), [batch]);
    disconnected.abort();
    await assert.rejects(reader.read());
    await second.body!.cancel();
    assert.equal(upstreamAborted, 2);
    const runtime = globalThis as typeof globalThis & { Netlify?: { env: { get(name: string): string | undefined } } };
    const originalNetlify = runtime.Netlify;
    runtime.Netlify = { env: { get: name => process.env[name] } };
    let resumed;
    try {
      resumed = await youtubeEdge(new Request(
        'https://streamerspace.com.br/api/v1/integrations/youtube/liveChat/messages/stream?' +
          start + '&pageToken=' + encodeURIComponent(batch.nextPageToken),
        { headers: { Authorization: 'Bearer ' + desktopToken } },
      ));
    } finally {
      runtime.Netlify = originalNetlify;
    }
    assert.equal(resumed.status, 200);
    assert.deepEqual(await resumed.json(), [batch]);

    const reservations = await Promise.all(Array.from({ length: 3 }, () => reserveYoutubeRequest(subject, anotherVideo, true)));
    assert.equal(reservations.filter(Boolean).length, 2);
    for (const reservation of reservations) await reservation?.release();
  } finally {
    globalThis.fetch = originalFetch;
    await sql`DELETE FROM streamer_youtube_requests WHERE video_id IN (${video}, ${anotherVideo})`;
  }
});
