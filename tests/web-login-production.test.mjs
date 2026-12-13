import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setEnvironmentContext } from '@netlify/blobs';

test('sessão web persiste entre visitas e renova com o Neon mesmo quando a credencial do Blobs muda', {
  skip: process.env.TEST_DEVICE_BUILD !== 'yes',
}, async t => {
  const site = 'https://streamerspace.com.br';
  const base = 'https://neon.example/auth';
  const google = 'https://accounts.google.com/o/oauth2/v2/auth';
  const blobs = 'https://blobs.example';
  const day = 24 * 60 * 60 * 1000;
  const start = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: start });
  let expiresAt = start + 7 * day;
  let neonToken = 'session';
  let signedOut = false;
  const context = process.env.NETLIFY_BLOBS_CONTEXT;
  const config = { NEON_AUTH_BASE_URL: base, STREAMER_WEB_AUTH_ISSUER: base };
  for (const [key, value] of Object.entries(config)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  t.after(() => {
    if (context === undefined) delete process.env.NETLIFY_BLOBS_CONTEXT;
    else process.env.NETLIFY_BLOBS_CONTEXT = context;
  });
  const data = new Map();
  let credential;
  function rotate(token) {
    credential = token;
    setEnvironmentContext({ token, siteID: 'site-test', edgeURL: 'https://cached.example', uncachedEdgeURL: blobs });
  }
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    if (url.href === base + '/sign-in/social') {
      return Response.json({ url: google }, {
        headers: { 'Set-Cookie': '__Secure-neon-auth.session_challenge=challenge; Secure; HttpOnly' },
      });
    }
    if (url.origin === new URL(base).origin && url.pathname === '/auth/get-session' && url.search) {
      assert.equal(init.headers.Cookie, '__Secure-neon-auth.session_challenge=challenge');
      return Response.json({}, {
        headers: { 'Set-Cookie': '__Secure-neon-auth.session_token=' + neonToken + '; Secure; HttpOnly' },
      });
    }
    if (url.href === base + '/get-session') {
      if (signedOut) return Response.json(null);
      assert.equal(init.headers.Cookie, '__Secure-neon-auth.session_token=' + neonToken);
      const headers = {};
      if (Date.now() === start + 2 * day) {
        expiresAt = Date.now() + 7 * day;
        neonToken = 'renewed';
        headers['Set-Cookie'] = '__Secure-neon-auth.session_token=' + neonToken + '; Secure; HttpOnly';
      }
      return Response.json({
        user: { id: 'google-user', name: 'Teste', email: 'test@example.com' },
        session: { userId: 'google-user', expiresAt: new Date(expiresAt).toISOString() },
      }, { headers });
    }
    if (url.href === base + '/sign-out') {
      assert.equal(init.headers.Cookie, '__Secure-neon-auth.session_token=' + neonToken);
      signedOut = true;
      return Response.json({ success: true });
    }
    assert.equal(url.origin, blobs);
    assert.match(url.pathname, /^\/site-test\/site:astro-sessions\/[a-f0-9-]+$/);
    if (new Headers(init.headers).get('authorization') !== 'Bearer ' + credential) {
      return new Response('Failed to decode token: Token expired', { status: 401 });
    }
    const method = init.method.toUpperCase();
    if (method === 'PUT') {
      data.set(url.pathname, init.body);
      return new Response(null, { status: 200 });
    }
    if (method === 'DELETE') {
      data.delete(url.pathname);
      return new Response(null, { status: 204 });
    }
    assert.equal(method, 'GET');
    return new Response(data.get(url.pathname) ?? null, { status: data.has(url.pathname) ? 200 : 404 });
  });
  const { createHandler } = await import('../.netlify/build/entry.mjs');
  const handler = createHandler({});
  rotate('first');
  const login = await handler(new Request(site + '/api/auth/login', {
    method: 'POST', headers: { Origin: site }, body: new URLSearchParams({ section: 'perfil' }),
  }), { ip: '192.0.2.1' });
  assert.equal(login.status, 303);
  assert.equal(login.headers.get('location'), google);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  rotate('second');
  const callback = await handler(new Request(site + '/api/auth/callback?neon_auth_session_verifier=fixture', {
    headers: { Cookie: cookie },
  }), { ip: '192.0.2.1' });
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get('location'), '/conta/perfil/?sessao=iniciada');
  const persistent = callback.headers.get('set-cookie');
  assert.match(persistent, /Max-Age=2592000/i);
  assert.match(persistent, /; Secure/i);
  assert.match(persistent, /; HttpOnly/i);
  assert.match(persistent, /SameSite=Lax/i);
  const sessionCookie = persistent.split(';')[0];
  assert.notEqual(sessionCookie, cookie);
  const visit = (path, options = {}) => handler(new Request(site + path, {
    ...options, headers: { Cookie: sessionCookie, ...options.headers },
  }), { ip: '192.0.2.1' });

  t.mock.timers.setTime(start + 2 * day);
  rotate('third');
  const renewed = await visit('/api/auth/me');
  assert.equal(renewed.status, 200);
  assert.equal((await renewed.json()).authenticated, true);
  assert.match(renewed.headers.get('set-cookie'), /Max-Age=2592000/i);

  t.mock.timers.setTime(start + 8 * day);
  const restored = await visit('/api/auth/me');
  assert.equal((await restored.json()).authenticated, true);
  assert.equal(restored.headers.get('set-cookie'), null);

  t.mock.timers.setTime(expiresAt + 1);
  const expired = await visit('/api/auth/me');
  assert.equal((await expired.json()).authenticated, false);
  t.mock.timers.setTime(start + 8 * day);

  const crossOrigin = await visit('/api/auth/logout', { method: 'POST', headers: { Origin: 'https://other.example' } });
  assert.equal(crossOrigin.status, 403);
  assert.equal(signedOut, false);
  const logout = await visit('/api/auth/logout', { method: 'POST', headers: { Origin: site } });
  assert.equal(logout.status, 303);
  assert.match(logout.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/i);
  assert.equal(signedOut, true);
  const afterLogout = await visit('/api/auth/me');
  assert.equal((await afterLogout.json()).authenticated, false);
});
