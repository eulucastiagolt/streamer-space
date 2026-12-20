import { planRules } from '../src/lib/plan-rules.ts';
import { deviceDatabase, deviceResponse } from './device-fixture.mjs';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { issueDesktopToken } from '../src/lib/desktop-jwt.ts';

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
  // Never write random identities to the development account database.
  delete process.env.STREAMER_ACCOUNTS_DATABASE_URL;
  delete process.env.STREAMER_BENEFITS_DATABASE_URL;
  if (process.env.TEST_ACCOUNTS_DATABASE_URL) {
    process.env.STREAMER_ACCOUNTS_DATABASE_URL = process.env.TEST_ACCOUNTS_DATABASE_URL;
  }
  process.env.STREAMER_AUTH_ISSUER = issuer;
  process.env.STREAMER_AUTH_AUDIENCE = 'streamer-api';
  process.env.STREAMER_AUTH_JWKS_URL = issuer + 'jwks';
  process.env.NEON_AUTH_BASE_URL = issuer + 'auth';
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
  const anaSubject = randomUUID();
  const biaSubject = randomUUID();
  const anaId = createHash('sha256').update(JSON.stringify([issuer, anaSubject])).digest('hex');
  const desktopKey = randomBytes(32);
  process.env.STREAMER_DEVICE_JWT_SECRET = desktopKey.toString('hex');
  const sid = randomUUID();
  const anaDesktop = await issueDesktopToken(anaId, desktopKey, sid);
  process.env.STREAMER_ACCOUNTS_DATABASE_URL ||= deviceDatabase;
  const jwt = (sub, audience = 'streamer-api', expiry = '5m') => new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', kid: 'login-key' })
    .setIssuer(issuer).setSubject(sub).setAudience(audience).setExpirationTime(expiry).sign(loginKey.privateKey);
  const [ana, bia, wrongAudience, expired] = await Promise.all([
    jwt(anaSubject), jwt(biaSubject), jwt(anaSubject, 'desktop'), jwt(biaSubject, 'streamer-api', '1 minute ago'),
  ]);
  let failDelete = false;
  let failChannel;
  let revoked = false;
  let challenge = 0;

  const fetchLocal = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const url = new URL(input);
    if (url.pathname === '/sql' && String(options.body).includes('FROM ss_device_sessions')) return deviceResponse(options,anaId,sid);
    if (url.href === issuer + 'jwks') return Response.json({ keys: [jwk] });
    if (url.href.startsWith(issuer + 'auth/')) {
      assert.equal(options.headers.Origin, site);
      const body = options.body && JSON.parse(options.body);
      switch (url.pathname) {
        case '/auth/sign-in/social':
          assert.equal(body.provider, 'google');
          assert.equal(body.callbackURL, site + '/api/auth/callback');
          challenge++;
          return Response.json({ url: 'https://accounts.google.com/o/oauth2/v2/auth' }, {
            headers: { 'Set-Cookie': '__Secure-neon-auth.session_challenge=' + challenge + '; Secure; HttpOnly' },
          });
        case '/auth/get-session': {
          const verifier = url.searchParams.get('neon_auth_session_verifier');
          if (verifier) {
            assert.equal(options.headers.Cookie, '__Secure-neon-auth.session_challenge=' + challenge);
            if (verifier !== 'ana' && verifier !== 'bia') return new Response(null, { status: 401 });
            return Response.json({}, { headers: { 'Set-Cookie': '__Secure-neon-auth.session_token=' + verifier + '; Secure; HttpOnly' } });
          }
          if (revoked) return Response.json(null);
          const isBia = options.headers.Cookie === '__Secure-neon-auth.session_token=bia';
          const id = isBia ? biaSubject : anaSubject;
          return Response.json({
            user: { id, image: 'https://lh3.googleusercontent.com/a/test', name: isBia ? 'Bia' : 'Ana da live', email: isBia ? 'bia@example.test' : 'ana@example.test', emailVerified: !isBia },
            session: { userId: id, expiresAt: new Date(Date.now() + 60000) },
          });
        }

        case '/auth/sign-out':
          revoked = true;
          return Response.json({ success: true });
      }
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
  assert.deepEqual(await call(anaDesktop), await call(ana));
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
  assert.equal((await relay(anaDesktop, 'beta')).status, 403);

  async function openRelay(token, channel, watched, event) {
    const pending = relay(token, channel);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal((await send(webhook(watched, event))).status, 204);
    return pending;
  }
  const initial = await openRelay(anaDesktop, 'alpha', 123, 10);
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

  if (!process.env.TEST_ACCOUNTS_DATABASE_URL) delete process.env.STREAMER_ACCOUNTS_DATABASE_URL;
  const web = (path, options = {}) => send(new Request(site + path, options));
  const credentials = await web('/api/v1/account/me', { headers: { Authorization: 'Bearer ' + ana } });
  assert.equal(credentials.status, 200);
  const profile = await credentials.json();
  assert.equal(profile.account.id, anaId);
  assert.deepEqual(profile, { account: { id: anaId, expiresAt: profile.account.expiresAt, plan: 'free', planRules: planRules.free, email: null, createdAt: null, partnership: null } });
  assert.ok(Number.isSafeInteger(profile.account.expiresAt) && profile.account.expiresAt > Date.now());
  assert.equal((await web('/api/v1/account/me')).status, 401);
  assert.equal((await web('/api/v1/account/me', { headers: { Authorization: 'Bearer e30.e30.e30' } })).status, 401);
  assert.equal((await web('/api/v1/account/me', { headers: { Authorization: 'Bearer ' + wrongAudience } })).status, 401);

  const sessionCookie = response => response.headers.getSetCookie().at(-1).split(';', 1)[0];
  const anonymousSession = await web('/api/auth/me');
  assert.equal(anonymousSession.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await anonymousSession.json(), { authenticated: false });
  const legacy = await web('/conta/?secao=faturamento&beneficio=ok');
  assert.equal(legacy.status, 302);
  assert.equal(legacy.headers.get('location'), '/conta/faturamento/?beneficio=ok');
  assert.equal((await web('/conta/')).headers.get('location'), '/conta/perfil/');
  const anonymous = await (await web('/conta/perfil/')).text();
  assert.match(anonymous, /aria-controls="login-dialog"/);
  assert.match(anonymous, /<dialog id="login-dialog"/);
  assert.match(anonymous, /Entrar com Google/);
  assert.doesNotMatch(anonymous, /type="password"|Esqueci a senha|Criar conta/);
  const start = origin => web('/api/auth/login', { method: 'POST', headers: { Origin: origin } });
  assert.equal((await start('https://example.test')).status, 403);
  const path = '/api/auth/callback?neon_auth_session_verifier=';
  assert.equal((await web(path + 'ana')).headers.get('location'), '/conta/perfil/?erro=login');
  const signIn = async verifier => {
    const login = await start(site);
    assert.equal(login.headers.get('location'), 'https://accounts.google.com/o/oauth2/v2/auth');
    const headers = { Cookie: sessionCookie(login) };
    const result = await web(path + verifier, { headers });
    assert.equal((await web(path + verifier, { headers })).headers.get('location'), '/conta/perfil/?erro=login');
    return result;
  };
  assert.equal((await signIn('invalid')).headers.get('location'), '/conta/perfil/?erro=login');
  const callback = await signIn('ana');
  assert.equal(callback.headers.get('location'), '/conta/perfil/?sessao=iniciada');
  const authenticatedCookie = sessionCookie(callback);
  const accountPage = await web('/conta/perfil/', { headers: { Cookie: authenticatedCookie } });
  assert.equal(accountPage.headers.get('cache-control'), 'private, no-store');
  const signedInAccount = await accountPage.text();
  const liveProfile = Boolean(process.env.STREAMER_ACCOUNTS_DATABASE_URL);
  assert.equal(accountPage.status, liveProfile ? 200 : 503);
  assert.match(signedInAccount, /Ana da live/);
  if (liveProfile) assert.match(signedInAccount, /value="ana@example.test" readonly/);
  for (const endpoint of ['/api/account/agencies','/api/account/benefits']) {
    const post = headers => web(endpoint, {
      method:'POST', headers:{Origin:site,...headers},
      body:new URLSearchParams({action:'create',scope:'admin',isAdmin:'true',id:anaId}),
    });
    assert.equal((await post({Authorization:'Bearer '+anaDesktop})).status,401);
    assert.equal((await post({Cookie:authenticatedCookie})).status,403);
  }
  assert.match(signedInAccount, /Baixar aplicativo/);
  assert.match(signedInAccount, /class="account-actions" hidden/);
  assert.match(signedInAccount, /class="header-account-link" href="\/conta\/perfil\/" aria-current="page">Ver perfil/);
  assert.deepEqual(await (await web('/api/auth/me', {
    headers: { Cookie: authenticatedCookie },
  })).json(), { authenticated: true, name: 'Ana da live', email: 'ana@example.test', photo: 'https://lh3.googleusercontent.com/a/test' });
  revoked = true;
  assert.deepEqual(await (await web('/api/auth/me', { headers: { Cookie: authenticatedCookie } })).json(), { authenticated: false });
  revoked = false;
  const action = (name, { cookie = authenticatedCookie, origin = site, body } = {}) => web('/api/account/profile?acao=' + name, {
    method: 'POST', headers: { Cookie: cookie, Origin: origin }, body,
  });
  assert.ok(signedInAccount.includes('https://lh3.googleusercontent.com/a/test'));
  assert.doesNotMatch(signedInAccount, /type="file"|Foto de perfil|Alterar foto no Google/);
  const security = await (await web('/conta/seguranca/', { headers: { Cookie: authenticatedCookie } })).text();
  assert.match(security, /Dados da conta/);
  assert.doesNotMatch(security, /Acesso com Google|Gerenciar segurança no Google/);
  assert.equal((await action('avatar')).status, 400);
  assert.equal((await action('remover-avatar')).status, 400);
  assert.equal((await action('nome', { origin: 'https://example.test' })).status, 403);
  assert.equal((await action('nome', { body: new URLSearchParams({ nome: '' }) })).status, 403);
  const planPage = await web('/conta/faturamento/', { headers: { Cookie: authenticatedCookie } });
  assert.equal(planPage.status, 200);
  const billingPage = await planPage.text();
  assert.doesNotMatch(billingPage, /Forma de pagamento|billing-details|Modo de teste/);
  assert.match(billingPage, /Pro mensal/);
  assert.match(billingPage, /Pro anual/);
  assert.match(billingPage, /99,80\/ano/);
  assert.doesNotMatch(billingPage, /Ativo em teste|Retomar checkout/);
  assert.equal((await action('senha')).status, 400);

  if (liveProfile) {
    const csrf = signedInAccount.match(/acao=nome"[^>]*>\s*<input[^>]*name="csrf" value="([^"]+)"/)[1];
    assert.match((await action('nome', { body: new URLSearchParams({ csrf, nome: '' }) })).headers.get('location'), /nome-invalido/);
    const name = 'Perfil teste ' + Date.now();
    assert.match((await action('nome', { body: new URLSearchParams({ csrf, nome: name }) })).headers.get('location'), /perfil-salvo/);
    const ownPage = await web('/conta/perfil/', { headers: { Cookie: authenticatedCookie } });
    assert.match(await ownPage.text(), new RegExp(name));

    const biaCallback = await signIn('bia');
    const biaCookie = sessionCookie(biaCallback);
    const otherPage = await web('/conta/perfil/?id=' + profile.account.id, { headers: { Cookie: biaCookie } });
    assert.doesNotMatch(await otherPage.text(), new RegExp(name));

  }
  assert.equal((await web('/api/auth/logout', { method: 'POST', headers: {
    Cookie: authenticatedCookie, Origin: 'https://example.test',
  } })).status, 403);
  assert.equal((await web('/api/auth/logout', { method: 'POST', headers: {
    Cookie: authenticatedCookie, Origin: site,
  } })).status, 303);
  const loggedOut = await web('/conta/perfil/', { headers: { Cookie: authenticatedCookie } });
  assert.doesNotMatch(await loggedOut.text(), /Ana da live/);
  assert.deepEqual(await (await web('/api/auth/me', {
    headers: { Cookie: authenticatedCookie },
  })).json(), { authenticated: false });

  assert.equal(revoked, true);

});
