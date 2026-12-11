import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

test('fontes Kick e área de conta pelo adaptador Netlify', { timeout: 65000 }, async t => {
  const entries = new Map();
  let version = 0;
  const storage = createServer(async (request, response) => {
    if (request.method === 'DELETE') {
      entries.delete(request.url);
      return response.writeHead(204).end();
    }
    if (request.method === 'GET') {
      const entry = entries.get(request.url);
      if (!entry) return response.writeHead(404).end();
      if (request.headers['if-none-match'] === entry.etag) return response.writeHead(304, { ETag: entry.etag }).end();
      return response.writeHead(200, { ETag: entry.etag }).end(entry.body);
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const entry = entries.get(request.url);
    const match = request.headers['if-match'];
    const matches = request.headers['if-none-match'] === '*' ? !entry : !match || match === entry?.etag;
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
  process.env.STREAMER_AUTH_WEB_CLIENT_ID = 'streamer-web';
  process.env.STREAMER_AUTH_WEB_CLIENT_SECRET = 'fixture-web-secret';
  process.env.KICK_CLIENT_ID = 'fixture-client';
  process.env.KICK_CLIENT_SECRET = 'fixture-secret';
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({
    siteID: 'test', token: 'test', edgeURL: origin, uncachedEdgeURL: origin,
  })).toString('base64');

  const eventType = 'chat.message.sent';
  const eventTypes = [eventType, 'channel.followed', 'channel.subscription.new', 'channel.subscription.renewal',
    'channel.subscription.gifts', 'kicks.gifted'];
  const channels = { alpha: 123, beta: 456 };
  const subscriptions = new Map();
  const creates = [];
  const removals = [];
  const eventKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const loginKey = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...await exportJWK(loginKey.publicKey), kid: 'login-key', alg: 'RS256' };
  const anaSubject = 'auth0|' + randomUUID();
  const biaSubject = 'google-oauth2|' + randomUUID();
  const jwt = (sub, audience = 'streamer-api', expiry = '5m') => new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', kid: 'login-key' })
    .setIssuer(issuer).setSubject(sub).setAudience(audience).setExpirationTime(expiry).sign(loginKey.privateKey);
  const [ana, bia, wrongAudience, expired] = await Promise.all([
    jwt(anaSubject), jwt(biaSubject), jwt(anaSubject, 'desktop'), jwt(biaSubject, 'streamer-api', '1 minute ago'),
  ]);
  let failDelete = false;
  let failChannel;
  let loginFields;
  let wrongNonce = false;
  let tokenRequests = 0;
  let passwordRequests = 0;

  const fetchLocal = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const url = new URL(input);
    if (url.href === issuer + 'jwks') return Response.json({ keys: [jwk] });
    if (url.href === issuer + 'oauth/token') {
      tokenRequests++;
      assert.equal(options.body.get('client_id'), 'streamer-web');
      assert.equal(options.body.get('client_secret'), 'fixture-web-secret');
      assert.equal(options.body.get('redirect_uri'), 'https://streamerspace.com.br/api/auth/callback');
      assert.equal(options.body.get('grant_type'), 'authorization_code');
      const challenge = createHash('sha256').update(options.body.get('code_verifier')).digest('base64url');
      assert.equal(challenge, loginFields.get('code_challenge'));
      const isBia = options.body.get('code') === 'bia';
      const idToken = await new SignJWT({
        nonce: wrongNonce ? 'wrong' : loginFields.get('nonce'),
        name: isBia ? 'Bia da live' : 'Ana da live',
        email: isBia ? 'bia@example.test' : 'ana@example.test', email_verified: true,
      }).setProtectedHeader({ alg: 'RS256', kid: 'login-key' }).setIssuer(issuer)
        .setSubject(isBia ? biaSubject : anaSubject)
        .setAudience('streamer-web').setExpirationTime('5m').sign(loginKey.privateKey);
      return Response.json({ access_token: isBia ? bia : ana, id_token: idToken });
    }
    if (url.href === issuer + 'dbconnections/change_password') {
      passwordRequests++;
      assert.deepEqual(JSON.parse(options.body), {
        email: 'ana@example.test', connection: 'Username-Password-Authentication', client_id: 'streamer-web',
      });
      return new Response('OK');
    }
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
      return Response.json({ data: channels[slug] ? [{ slug, broadcaster_user_id: channels[slug], stream: { is_live: slug === 'alpha', viewer_count: 42 } }] : [] });
    }
    assert.ok(url.pathname.endsWith('/events/subscriptions'));
    if (options.method === 'POST') {
      const body = JSON.parse(options.body);
      assert.equal(body.method, 'webhook');
      const channel = body.broadcaster_user_id;
      if (channel === failChannel) return Response.json({}, { status: 403 });
      const saved = subscriptions.get(channel) ?? new Map();
      assert.deepEqual(body.events, eventTypes.filter(type => !saved.has(type)).map(name => ({ name, version: 1 })));
      const data = body.events.map(({ name }, index) => {
        const id = '01MD3HTP3EGS5MK5B0DEQ' + String(creates.length * 10 + index + 1).padStart(5, '0');
        saved.set(name, id);
        return { name, version: 1, subscription_id: id };
      });
      creates.push(channel);
      subscriptions.set(channel, saved);
      return Response.json({ data });
    }
    if (options.method === 'DELETE') {
      if (failDelete) return Response.json({}, { status: 500 });
      const ids = url.searchParams.getAll('id');
      for (const [channel, current] of subscriptions) {
        for (const [type, id] of current) if (ids.includes(id)) current.delete(type);
        if (!current.size) {
          subscriptions.delete(channel);
          removals.push(channel);
        }
      }
      return new Response(null, { status: 204 });
    }
    const channel = Number(url.searchParams.get('broadcaster_user_id'));
    return Response.json({ data: [...(subscriptions.get(channel) ?? [])].map(([event, id]) =>
      ({ id, broadcaster_user_id: channel, event, version: 1, method: 'webhook' })) });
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

  function webhook(channel, number, { alter = false, type = eventType,
    subscription = subscriptions.get(channel)?.get(type), payload = {} } = {}) {
    const eventId = '01MD3HTP3EGS5MK5B0DEQ' + String(number).padStart(5, '0');
    const timestamp = new Date().toISOString();
    const body = JSON.stringify({ broadcaster: { user_id: channel }, sender: { username: 'Teste' },
      message_id: String(number), content: 'olá ' + channel, ...payload }, null, 2) + '\n';
    const signature = sign('sha256', Buffer.from(eventId + '.' + timestamp + '.' + body), eventKey.privateKey).toString('base64');
    return new Request(site + '/api/kick/webhook', {
      method: 'POST',
      headers: {
        'kick-event-message-id': eventId,
        'kick-event-subscription-id': subscription,
        'kick-event-message-timestamp': timestamp,
        'kick-event-signature': signature,
        'kick-event-type': type,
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
  assert.equal(subscriptions.get(123).size, 6);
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
  assert.equal((await send(webhook(456, 2, { subscription: subscriptions.get(123).get(eventType) }))).status, 204);
  assert.equal((await send(webhook(456, 3))).status, 204);
  const a = await call(ana, '/123/events');
  const b = await call(bia, '/123/events');
  assert.deepEqual(a.data.events.map(message => message.id), ['1']);
  assert.deepEqual(b.data.events, a.data.events);
  assert.deepEqual((await call(bia, '/456/events')).data.events.map(message => message.id), ['3']);
  assert.equal((await call(ana, '/456/events')).status, 404);
  assert.deepEqual((await call(ana, '/123/events?cursor=' + a.data.cursor)).data.events, []);

  async function relay(token, channel, cursor, signal) {
    const query = new URLSearchParams();
    if (channel !== undefined) query.set('channel', channel);
    if (cursor !== undefined) query.set('cursor', cursor);
    const response = await send(new Request(site + '/api/v1/integrations/kick/events?' + query, {
      headers: token ? { Authorization: 'Bearer ' + token } : undefined, signal,
    }));
    assert.match(response.headers.get('content-type'), /^application\/json/);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const body = await response.text();
    assert.ok(Buffer.byteLength(body) <= 256 * 1024);
    return { status: response.status, data: JSON.parse(body) };
  }

  assert.equal((await relay(null, 'alpha')).status, 401);
  assert.equal((await relay(wrongAudience, 'alpha')).status, 401);
  assert.equal((await relay(ana)).status, 400);
  assert.equal((await relay(ana, 'missing')).status, 404);
  assert.equal((await relay(ana, 'beta')).status, 403);

  async function openRelay(token, channel, watched, event) {
    const pending = relay(token, channel);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal((await send(webhook(watched, event))).status, 204);
    return pending;
  }
  const initial = await openRelay(ana, 'alpha', 123, 10);
  assert.equal(initial.status, 200);
  assert.equal(initial.data.live, true);
  assert.equal(initial.data.viewerCount, 42);
  assert.match(initial.data.cursor, /^[A-Za-z0-9._~-]{1,512}$/);
  assert.deepEqual(initial.data.events.map(event => event.payload.message_id), ['10']);
  assert.equal(initial.data.events[0].payload.broadcaster.channel_slug, 'alpha');
  assert.equal((await relay(bia, 'alpha', initial.data.cursor)).status, 410);
  assert.equal((await relay(bia, 'beta', initial.data.cursor)).status, 410);
  assert.equal((await relay(ana, 'alpha', initial.data.cursor + 'a')).status, 410);

  assert.equal((await send(webhook(123, 11, {
    type: 'channel.followed', subscription: subscriptions.get(123).get(eventType),
  }))).status, 204);
  for (const [index, type] of eventTypes.entries()) {
    const event = webhook(123, 12 + index, { type, payload: { content: 'Olá [emote:42:Teste]' } });
    assert.equal((await send(event.clone())).status, 204);
    assert.equal((await send(event)).status, 204);
  }
  for (let number = 18; number < 48; number++) assert.equal((await send(webhook(123, number))).status, 204);
  const renewed = await jwt(anaSubject, 'streamer-api', '10m');
  const page = await relay(renewed, 'alpha', initial.data.cursor);
  assert.equal(page.status, 200);
  assert.equal(page.data.events.length, 30);
  assert.deepEqual(page.data.events.slice(0, 6).map(event => event.type), eventTypes);
  assert.equal(page.data.events[0].payload.content, 'Olá [emote:42:Teste]');
  const rest = await relay(renewed, 'alpha', page.data.cursor);
  const combined = [...page.data.events, ...rest.data.events];
  assert.deepEqual(combined.map(event => Number(event.id.slice(-5))), Array.from({ length: 36 }, (_, index) => index + 12));

  for (let number = 48; number < 54; number++) {
    assert.equal((await send(webhook(123, number, { type: 'kicks.gifted', payload: { gift: { message: 'á'.repeat(28000) } } }))).status, 204);
  }
  const large = await relay(ana, 'alpha', rest.data.cursor);
  assert.equal(large.data.events.length, 4);
  assert.equal((await relay(ana, 'alpha', large.data.cursor)).data.events.length, 2);
  const offline = await openRelay(bia, 'beta', 456, 54);
  assert.equal(offline.data.live, false);
  assert.equal(offline.data.viewerCount, null);

  const quietStarted = performance.now();
  const quiet = relay(bia, 'beta', offline.data.cursor).then(result => {
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.events, []);
    assert.match(result.data.cursor, /^[A-Za-z0-9._~-]{1,512}$/);
    assert.ok(performance.now() - quietStarted >= 24_000);
  });

  assert.equal((await call(ana, '/123', 'PUT', { active: false })).status, 200);
  assert.equal((await relay(ana, 'alpha', rest.data.cursor)).status, 403);
  assert.ok(subscriptions.has(123));
  assert.deepEqual(removals, []);
  assert.equal((await send(webhook(123, 4))).status, 204);
  assert.deepEqual(await call(ana, '/123/events?cursor=' + a.data.cursor),
    { status: 409, data: { error: { code: 'source_inactive' } } });
  const continuing = await call(bia, '/123/events?cursor=' + b.data.cursor);
  assert.equal(continuing.status, 200);
  assert.equal(continuing.data.events.at(-1).id, '4');
  assert.equal((await call(ana, '/123', 'PUT', { active: true })).status, 200);
  assert.equal((await call(ana, '/123/events?cursor=' + a.data.cursor)).status, 410);
  assert.deepEqual((await call(ana, '/123/events')).data.events, []);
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
  await quiet;
  assert.equal((await call(bia, '/456', 'DELETE')).status, 204);
  assert.equal(subscriptions.size, 0);
  assert.deepEqual(removals, [123, 456]);
  assert.deepEqual((await call(ana)).data.sources, []);
  assert.deepEqual((await call(bia)).data.sources, []);

  const web = (path, options = {}) => send(new Request(site + path, options));
  const credentials = await web('/api/v1/account/me', { headers: { Authorization: 'Bearer ' + ana } });
  assert.equal(credentials.status, 200);
  const profile = await credentials.json();
  assert.equal(profile.account.id, createHash('sha256').update(JSON.stringify([issuer, anaSubject])).digest('hex'));
  assert.deepEqual(profile, { account: { id: profile.account.id, expiresAt: profile.account.expiresAt } });
  assert.ok(Number.isSafeInteger(profile.account.expiresAt) && profile.account.expiresAt > Date.now());
  assert.equal((await web('/api/v1/account/me')).status, 401);
  assert.equal((await web('/api/v1/account/me', { headers: { Authorization: 'Bearer e30.e30.e30' } })).status, 401);
  assert.equal((await web('/api/v1/account/me', { headers: { Authorization: 'Bearer ' + wrongAudience } })).status, 401);

  const sessionCookie = response => response.headers.getSetCookie().at(-1).split(';', 1)[0];
  const anonymousSession = await web('/api/auth/me');
  assert.equal(anonymousSession.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await anonymousSession.json(), { authenticated: false });
  const signup = await web('/api/auth/login?modo=cadastro');
  assert.equal(signup.status, 303);
  const signupUrl = new URL(signup.headers.get('location'));
  assert.equal(signupUrl.searchParams.get('screen_hint'), 'signup');
  assert.equal(signupUrl.searchParams.get('prompt'), 'login');
  const anonymousAccount = await (await web('/conta/')).text();
  assert.match(anonymousAccount, /class="account-login" href="\/api\/auth\/login">Entrar/);
  assert.match(anonymousAccount, /class="account-signup" href="\/api\/auth\/login\?modo=cadastro">Criar conta/);

  const firstLogin = await web('/api/auth/login');
  assert.equal(firstLogin.status, 303);
  const firstCookie = sessionCookie(firstLogin);
  loginFields = new URL(firstLogin.headers.get('location')).searchParams;
  assert.equal(loginFields.get('audience'), 'streamer-api');
  assert.equal(loginFields.get('scope'), 'openid profile email');
  assert.equal(loginFields.get('code_challenge_method'), 'S256');
  assert.equal(loginFields.has('screen_hint'), false);
  const state = loginFields.get('state');
  const badState = await web('/api/auth/callback?code=fake&state=wrong', { headers: { Cookie: firstCookie } });
  assert.equal(badState.headers.get('location'), '/conta/?erro=login');
  assert.equal(tokenRequests, 0);
  const missingSession = await web('/api/auth/callback?code=fake&state=' + state);
  assert.equal(missingSession.headers.get('location'), '/conta/?erro=login');
  const callbackPath = '/api/auth/callback?code=fake&state=' + state;
  const callback = await web(callbackPath, { headers: { Cookie: firstCookie } });
  assert.equal(callback.headers.get('location'), '/conta/?sessao=iniciada');
  const authenticatedCookie = sessionCookie(callback);
  assert.notEqual(authenticatedCookie, firstCookie);
  const accountPage = await web('/conta/', { headers: { Cookie: authenticatedCookie } });
  assert.equal(accountPage.headers.get('cache-control'), 'private, no-store');
  const signedInAccount = await accountPage.text();
  const liveProfile = Boolean(process.env.STREAMER_ACCOUNTS_DATABASE_URL);
  assert.equal(accountPage.status, liveProfile ? 200 : 503);
  assert.match(signedInAccount, /Ana da live/);
  assert.match(signedInAccount, /class="account-actions" hidden/);
  assert.match(signedInAccount, /class="header-account-link" href="\/conta\/" aria-current="page">Minha conta/);
  assert.deepEqual(await (await web('/api/auth/me', {
    headers: { Cookie: authenticatedCookie },
  })).json(), { authenticated: true });
  const replay = await web(callbackPath, { headers: { Cookie: firstCookie } });
  assert.equal(replay.headers.get('location'), '/conta/?erro=login');
  assert.equal(tokenRequests, 1);
  const action = (name, { cookie = authenticatedCookie, origin = site, body } = {}) => web('/api/account/profile?acao=' + name, {
    method: 'POST', headers: { Cookie: cookie, Origin: origin }, body,
  });
  const avatarPath = '/api/account/profile?arquivo=avatar';
  assert.equal((await web(avatarPath)).status, 401);
  assert.equal((await action('nome', { origin: 'https://example.test' })).status, 403);
  assert.match((await action('nome', { body: new URLSearchParams({ nome: '' }) })).headers.get('location'), /nome-invalido/);
  const planPage = await web('/conta/?secao=faturamento', { headers: { Cookie: authenticatedCookie } });
  assert.equal(planPage.status, 200);
  assert.match(await planPage.text(), /Dispensada no plano Grátis/);
  assert.match((await action('senha')).headers.get('location'), /senha-enviada/);
  assert.equal(passwordRequests, 1);

  if (liveProfile) {
    const name = 'Perfil teste ' + Date.now();
    assert.match((await action('nome', { body: new URLSearchParams({ nome: name }) })).headers.get('location'), /perfil-salvo/);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFV0AAAAASUVORK5CYII=', 'base64');
    const form = new FormData();
    form.append('avatar', new Blob([png], { type: 'image/png' }), 'avatar.png');
    assert.match((await action('avatar', { body: form })).headers.get('location'), /avatar-salvo/);
    const ownPage = await web('/conta/', { headers: { Cookie: authenticatedCookie } });
    assert.match(await ownPage.text(), new RegExp(name));
    const ownAvatar = await web(avatarPath, { headers: { Cookie: authenticatedCookie } });
    assert.equal(ownAvatar.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await ownAvatar.arrayBuffer()), png);

    const biaLogin = await web('/api/auth/login');
    loginFields = new URL(biaLogin.headers.get('location')).searchParams;
    const biaCallback = await web('/api/auth/callback?code=bia&state=' + loginFields.get('state'), {
      headers: { Cookie: sessionCookie(biaLogin) },
    });
    const biaCookie = sessionCookie(biaCallback);
    const otherPage = await web('/conta/?id=' + profile.account.id, { headers: { Cookie: biaCookie } });
    assert.doesNotMatch(await otherPage.text(), new RegExp(name));
    assert.equal((await web(avatarPath + '&id=' + profile.account.id, { headers: { Cookie: biaCookie } })).status, 404);
    assert.match((await action('senha', { cookie: biaCookie })).headers.get('location'), /senha-indisponivel/);
    assert.equal(passwordRequests, 1);
    assert.match((await action('remover-avatar')).headers.get('location'), /avatar-removido/);
    assert.equal((await web(avatarPath, { headers: { Cookie: authenticatedCookie } })).status, 404);
  }
  assert.equal((await web('/api/auth/logout', { method: 'POST', headers: {
    Cookie: authenticatedCookie, Origin: 'https://example.test',
  } })).status, 403);
  assert.equal((await web('/api/auth/logout', { method: 'POST', headers: {
    Cookie: authenticatedCookie, Origin: site,
  } })).status, 303);
  const loggedOut = await web('/conta/', { headers: { Cookie: authenticatedCookie } });
  assert.doesNotMatch(await loggedOut.text(), /Ana da live/);
  assert.deepEqual(await (await web('/api/auth/me', {
    headers: { Cookie: authenticatedCookie },
  })).json(), { authenticated: false });

  wrongNonce = true;
  const secondLogin = await web('/api/auth/login');
  loginFields = new URL(secondLogin.headers.get('location')).searchParams;
  const badNonce = await web('/api/auth/callback?code=fake&state=' + loginFields.get('state'), {
    headers: { Cookie: sessionCookie(secondLogin) },
  });
  assert.equal(badNonce.headers.get('location'), '/conta/?erro=login');
});
