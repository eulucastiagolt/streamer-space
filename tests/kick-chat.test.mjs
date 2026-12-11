import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

test('fontes Kick por conta pelo adaptador Netlify', { timeout: 15000 }, async t => {
  const entries = new Map();
  let version = 0;
  const storage = createServer(async (request, response) => {
    if (request.method === 'GET') {
      const entry = entries.get(request.url);
      if (!entry) return response.writeHead(404).end();
      return response.writeHead(200, { ETag: entry.etag }).end(entry.body);
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const entry = entries.get(request.url);
    const matches = request.headers['if-none-match'] === '*' ? !entry : request.headers['if-match'] === entry?.etag;
    if (!matches) return response.writeHead(412).end();
    const etag = '"' + ++version + '"';
    entries.set(request.url, { body: Buffer.concat(chunks), etag });
    return response.writeHead(200, { ETag: etag }).end();
  });
  storage.listen(0, '127.0.0.1');
  await once(storage, 'listening');
  t.after(() => {
    storage.closeAllConnections();
    return new Promise(resolve => storage.close(resolve));
  });

  const origin = 'http://127.0.0.1:' + storage.address().port;
  const issuer = 'https://login.example.test/';
  process.env.STREAMER_AUTH_ISSUER = issuer;
  process.env.STREAMER_AUTH_AUDIENCE = 'streamer-api';
  process.env.STREAMER_AUTH_JWKS_URL = issuer + 'jwks';
  process.env.KICK_CLIENT_ID = 'fixture-client';
  process.env.KICK_CLIENT_SECRET = 'fixture-secret';
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({
    siteID: 'test', token: 'test', edgeURL: origin, uncachedEdgeURL: origin,
  })).toString('base64');

  const eventType = 'chat.message.sent';
  const channels = { alpha: 123, beta: 456 };
  const subscriptions = new Map();
  const creates = [];
  const removals = [];
  const eventKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const loginKey = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...await exportJWK(loginKey.publicKey), kid: 'login-key', alg: 'RS256' };
  const jwt = (sub, audience = 'streamer-api', expiry = '5m') => new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', kid: 'login-key' })
    .setIssuer(issuer).setSubject(sub).setAudience(audience).setExpirationTime(expiry).sign(loginKey.privateKey);
  const [ana, bia, wrongAudience, expired] = await Promise.all([
    jwt('ana'), jwt('bia'), jwt('ana', 'desktop'), jwt('bia', 'streamer-api', '1 minute ago'),
  ]);
  let failDelete = false;
  let failChannel;

  const fetchLocal = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const url = new URL(input);
    if (url.href === issuer + 'jwks') return Response.json({ keys: [jwk] });
    if (url.hostname === 'id.kick.com') {
      assert.equal(options.body.get('client_secret'), 'fixture-secret');
      assert.equal(options.body.get('grant_type'), 'client_credentials');
      return Response.json({ access_token: 'app-token', expires_in: 3600 });
    }
    if (url.hostname !== 'api.kick.com') return fetchLocal(input, options);
    if (url.pathname.endsWith('/public-key')) {
      return Response.json({ data: { public_key: eventKey.publicKey.export({ type: 'spki', format: 'pem' }) } });
    }
    assert.equal(options.headers.Authorization, 'Bearer app-token');
    if (url.pathname.endsWith('/channels')) {
      const slug = url.searchParams.get('slug');
      return Response.json({ data: channels[slug] ? [{ slug, broadcaster_user_id: channels[slug] }] : [] });
    }
    assert.ok(url.pathname.endsWith('/events/subscriptions'));
    if (options.method === 'POST') {
      const body = JSON.parse(options.body);
      assert.deepEqual(body.events, [{ name: eventType, version: 1 }]);
      assert.equal(body.method, 'webhook');
      const channel = body.broadcaster_user_id;
      if (channel === failChannel) return Response.json({}, { status: 403 });
      assert.equal(subscriptions.has(channel), false);
      const id = '01MD3HTP3EGS5MK5B0DEQ' + String(creates.length + 1).padStart(5, '0');
      creates.push(channel);
      subscriptions.set(channel, id);
      return Response.json({ data: [{ name: eventType, version: 1, subscription_id: id }] });
    }
    if (options.method === 'DELETE') {
      if (failDelete) return Response.json({}, { status: 500 });
      const id = url.searchParams.get('id');
      for (const [channel, current] of subscriptions) {
        if (current === id) {
          subscriptions.delete(channel);
          removals.push(channel);
          return new Response(null, { status: 204 });
        }
      }
      return new Response(null, { status: 404 });
    }
    const channel = Number(url.searchParams.get('broadcaster_user_id'));
    const id = subscriptions.get(channel);
    return Response.json({ data: id ? [{ id, broadcaster_user_id: channel, event: eventType, version: 1, method: 'webhook' }] : [] });
  });

  const { createHandler } = await import('../.netlify/build/entry.mjs');
  const send = request => createHandler({})(request, {});
  const site = 'https://streamerspace.com.br';
  const route = '/api/v1/kick/sources';

  async function call(token, path = '', method = 'GET', body) {
    const response = await send(new Request(site + route + path, {
      method,
      headers: token ? { Authorization: 'Bearer ' + token } : undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return { status: response.status, data: response.status === 204 ? null : await response.json() };
  }

  function webhook(channel, number, { alter = false, subscription = subscriptions.get(channel) } = {}) {
    const eventId = '01MD3HTP3EGS5MK5B0DEQ' + String(number).padStart(5, '0');
    const timestamp = new Date().toISOString();
    const body = JSON.stringify({ broadcaster: { user_id: channel }, sender: { username: 'Teste' },
      message_id: String(number), content: 'olá ' + channel }, null, 2) + '\n';
    const signature = sign('sha256', Buffer.from(eventId + '.' + timestamp + '.' + body), eventKey.privateKey).toString('base64');
    return new Request(site + '/api/kick/webhook', {
      method: 'POST',
      headers: {
        'kick-event-message-id': eventId,
        'kick-event-subscription-id': subscription,
        'kick-event-message-timestamp': timestamp,
        'kick-event-signature': signature,
        'kick-event-type': eventType,
        'kick-event-version': '1',
      },
      body: alter ? body.trim() : body,
    });
  }

  assert.equal((await call(null)).status, 401);
  assert.equal((await call(wrongAudience)).status, 401);
  assert.equal((await call(expired)).status, 401);
  assert.equal((await call(ana, '', 'POST', { channel: 'https://kick.com.example.test/alpha' })).status, 400);
  assert.equal((await call(ana, '', 'POST', { channel: 'missing' })).status, 422);
  assert.deepEqual((await call(ana, '', 'POST', { channel: 'https://kick.com/alpha' })).data,
    { id: '123', channel: 'alpha', status: 'stopped' });
  assert.equal((await call(bia, '', 'POST', { channel: 'beta' })).status, 200);
  assert.deepEqual((await call(bia)).data.sources.map(source => source.id), ['456']);
  assert.equal((await call(bia, '/123', 'PUT', { active: true })).status, 404);
  assert.equal((await call(bia, '/123', 'DELETE')).status, 404);
  assert.equal((await call(ana, '/123/events')).status, 409);
  assert.deepEqual(creates, []);

  assert.equal((await call(bia, '', 'POST', { channel: '@alpha' })).status, 200);
  const starts = await Promise.all([
    call(ana, '/123', 'PUT', { active: true }), call(bia, '/123', 'PUT', { active: true }),
  ]);
  assert.ok(starts.every(result => [200, 202].includes(result.status)));
  assert.equal((await call(ana)).data.sources[0].status, 'active');
  assert.deepEqual(creates, [123]);

  failChannel = 456;
  assert.equal((await call(bia, '/456', 'PUT', { active: true })).status, 422);
  assert.equal((await call(bia)).data.sources.find(source => source.id === '456').status, 'error');
  failChannel = undefined;
  assert.equal((await call(bia, '/456', 'PUT', { active: true })).status, 200);
  assert.deepEqual(creates, [123, 456]);

  assert.equal((await send(webhook(123, 1, { alter: true }))).status, 401);
  const first = webhook(123, 1);
  assert.deepEqual((await Promise.all([send(first.clone()), send(first)])).map(response => response.status), [204, 204]);
  assert.equal((await send(webhook(456, 2, { subscription: subscriptions.get(123) }))).status, 204);
  assert.equal((await send(webhook(456, 3))).status, 204);
  const a = await call(ana, '/123/events');
  assert.deepEqual(a.data.events.map(message => message.id), ['1']);
  assert.deepEqual((await call(bia, '/456/events')).data.events.map(message => message.id), ['3']);
  assert.equal((await call(ana, '/456/events')).status, 404);
  assert.deepEqual((await call(ana, '/123/events?cursor=' + a.data.cursor)).data.events, []);

  assert.equal((await call(ana, '/123', 'PUT', { active: false })).status, 200);
  assert.equal((await call(ana, '/123/events')).status, 409);
  assert.equal((await call(bia, '/123/events')).status, 200);
  assert.equal((await call(ana, '/123', 'PUT', { active: true })).status, 200);
  assert.equal((await call(ana, '/123/events?cursor=' + a.data.cursor)).status, 410);
  assert.equal((await call(ana, '/123', 'DELETE')).status, 204);
  assert.equal((await call(ana, '/123/events')).status, 404);
  assert.ok(subscriptions.has(123));
  assert.deepEqual(creates, [123, 456]);

  failDelete = true;
  assert.equal((await call(bia, '/123', 'DELETE')).status, 503);
  assert.equal((await call(bia, '/123/events')).status, 404);
  assert.deepEqual((await call(bia)).data.sources.map(source => source.id), ['456']);
  failDelete = false;
  assert.equal((await call(bia, '/123', 'DELETE')).status, 204);
  assert.equal((await call(bia, '/456', 'DELETE')).status, 204);
  assert.equal(subscriptions.size, 0);
  assert.deepEqual(removals, [123, 456]);
  assert.deepEqual((await call(ana)).data.sources, []);
  assert.deepEqual((await call(bia)).data.sources, []);
});
