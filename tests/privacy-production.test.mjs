import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { setEnvironmentContext } from '@netlify/blobs';
import { billingReference } from '../src/lib/billing.ts';
import { issueDesktopToken } from '../src/lib/desktop-jwt.ts';
import { accountId } from '../src/lib/streamer-account.ts';

const hash = value => createHash('sha256').update(value).digest('hex');

test('privacidade pela função Netlify e SQL local, sem envio a provedores reais', {
  skip: process.env.TEST_DEVICE_BUILD !== 'yes', timeout: 30000,
}, async t => {
  const site = 'https://streamerspace.com.br';
  const auth = 'https://privacy-neon.example/auth';
  const blobs = 'https://privacy-blobs.example';
  const sqlHost = 'https://api.example';
  const nameA = 'Conta fictícia A';
  const nameB = 'Conta fictícia B';
  const idA = accountId(auth, 'tester-a');
  const idB = accountId(auth, 'tester-b');
  const signingKey = randomBytes(32);
  Object.assign(process.env, {
    NEON_AUTH_BASE_URL: auth,
    STREAMER_WEB_AUTH_ISSUER: auth,
    STREAMER_ACCOUNTS_DATABASE_URL: 'postgres://fixture:fixture@privacy-db.example/test',
    STREAMER_BENEFITS_DATABASE_URL: 'postgres://fixture:fixture@privacy-db.example/test',
    STREAMER_DEVICE_JWT_SECRET: signingKey.toString('hex'),
    STREAMER_PRIVACY_STAFF_IDS: idA,
    STRIPE_LIVE_SECRET_KEY: 'sk_live_fixture',
    STRIPE_LIVE_MONTHLY_PRICE_ID: 'price_fixturemonthly',
    STRIPE_LIVE_ANNUAL_PRICE_ID: 'price_fixtureannual',
  });
  setEnvironmentContext({ token: 'fake', siteID: 'test', edgeURL: blobs, uncachedEdgeURL: blobs });
  const db = await PGlite.create({ serializers: { 16: String } });
  t.after(() => db.close());
  for (const filename of [
    '001-streamer-accounts.sql', '002-youtube-requests.sql', '003-partnerships.sql', '005-agencies.sql',
    '006-benefits.sql', '009-desktop.sql', '010-stripe-customers.sql', '012-desktop-sessions.sql',
    '013-admins.sql', '014-google-tts.sql', '015-email-studio.sql', '017-device-names.sql',
    '018-api-account-usage.sql', '019-privacy-requests.sql',
  ]) {
    await db.exec(await readFile(new URL('../db/migrations/' + filename, import.meta.url), 'utf8'));
  }
  await db.query('INSERT INTO ss_admins (account_id) VALUES ($1), ($2)', [idA,idB]);
  await db.query('INSERT INTO streamer_accounts (id, display_name) VALUES ($1,$2), ($3,$4)', [idA,nameA,idB,nameB]);
  await db.query("INSERT INTO ss_stripe_customers VALUES ($1,'cus_FixtureA')", [idA]);
  const sidA = randomUUID();
  const sidB = randomUUID();
  const refreshA = randomBytes(32).toString('base64url');
  const refreshB = randomBytes(32).toString('base64url');
  await db.query(`INSERT INTO ss_device_sessions (id,account_id,refresh_hash,device_name)
    VALUES ($1,$2,$3,'Notebook A'), ($4,$5,$6,'Notebook B')`, [sidA,idA,hash(refreshA),sidB,idB,hash(refreshB)]);
  await db.query(`INSERT INTO ss_device_codes (device_hash,user_hash,expires_at,state,account_id)
    VALUES ('approved-code','approved-user-code',now()+interval '5 minutes','approved',$1)`, [idA]);
  await db.query(`INSERT INTO ss_checkout_leads (account_id,live,email,plan,checkout_id)
    VALUES ($1,true,'a@example.test','monthly','cs_live_fixture')`, [idA]);

  const sessions = new Map();
  const sqlResult = async (connection, { query, params }) => {
    const result = await connection.query(query, params);
    return {
      fields: result.fields.map(({ name, dataTypeID }) => ({ name, dataTypeID })),
      rows: result.rows.map(row => result.fields.map(({ name }) => {
        const value = row[name];
        if (value === null) return null;
        if (value instanceof Date) return value.toISOString();
        if (value === true) return 't';
        if (value === false) return 'f';
        return String(value);
      })),
    };
  };
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    if (url.origin === sqlHost) {
      const incoming = JSON.parse(init.body);
      try {
        if (!incoming.queries) return Response.json(await sqlResult(db, incoming));
        const results = await db.transaction(async tx => {
          const rows = [];
          for (const query of incoming.queries) rows.push(await sqlResult(tx, query));
          return rows;
        });
        return Response.json({ results });
      } catch (cause) {
        t.diagnostic(String(cause));
        return Response.json({ message: cause.message, code: cause.code }, { status: 400 });
      }
    }
    if (url.origin === blobs) {
      if (init.method.toUpperCase() === 'PUT') {
        sessions.set(url.pathname, init.body);
        return new Response(null, { status: 200 });
      }
      if (init.method.toUpperCase() === 'DELETE') {
        sessions.delete(url.pathname);
        return new Response(null, { status: 204 });
      }
      return new Response(sessions.get(url.pathname) ?? null, { status: sessions.has(url.pathname) ? 200 : 404 });
    }
    if (url.origin === 'https://api.stripe.com') {
      assert.equal(init.method, 'GET');
      assert.equal(url.pathname, '/v1/checkout/sessions');
      assert.equal(url.searchParams.get('customer'), 'cus_FixtureA');
      return Response.json({ has_more: false, data: [{
        id: 'cs_live_fixture', livemode: true, mode: 'subscription', client_reference_id: billingReference(idA),
        customer: 'cus_FixtureA', currency: 'brl', amount_total: 2990, status: 'complete', payment_status: 'paid',
        metadata: { streamer_price: 'price_fixturemonthly' },
        subscription: { id: 'sub_FixtureA', livemode: true, status: 'active', cancel_at_period_end: false,
          items: { has_more: false, data: [{ quantity: 1, current_period_end: Math.floor(Date.now()/1000) + 86400,
            price: { id: 'price_fixturemonthly', livemode: true, currency: 'brl', unit_amount: 2990,
              recurring: { interval: 'month', interval_count: 1 } } }] } },
      }] });
    }
    if (url.href === auth + '/sign-in/social') {
      return Response.json({ url: 'https://accounts.google.com/o/oauth2/v2/auth' }, {
        headers: { 'Set-Cookie': '__Secure-neon-auth.session_challenge=fake; Secure; HttpOnly' },
      });
    }
    if (url.href.startsWith(auth + '/get-session?')) {
      const id = url.searchParams.get('neon_auth_session_verifier');
      assert.ok(id === 'tester-a' || id === 'tester-b');
      return Response.json({}, { headers: { 'Set-Cookie': '__Secure-neon-auth.session_token=' + id + '; Secure; HttpOnly' } });
    }
    if (url.href === auth + '/get-session') {
      const id = init.headers.Cookie.split('=')[1];
      return Response.json({
        user: { id, name: id === 'tester-a' ? nameA : nameB, email: id + '@example.test', emailVerified: true },
        session: { userId: id, expiresAt: new Date(Date.now() + 3600000).toISOString() },
      });
    }
    assert.fail('Chamada externa inesperada: ' + url.origin);
  });

  const { createHandler } = await import('../.netlify/build/entry.mjs');
  const handler = createHandler({});
  const takeCookie = res => res.headers.get('set-cookie').split(';')[0];
  const attr = async (res, name) => (await res.text()).match(new RegExp('name="' + name + '" value="([^"]+)"'))?.[1];
  const send = (path, cookie = '', form, origin = site) => handler(new Request(site + path, {
    method: form ? 'POST' : 'GET', headers: { Cookie: cookie, Origin: origin },
    body: form ? new URLSearchParams(form) : undefined,
  }), { ip: '192.0.2.25' });
  async function login(id) {
    const start = await send('/api/auth/login', '', {});
    assert.equal(start.status, 303);
    const complete = await send('/api/auth/callback?neon_auth_session_verifier=' + id, takeCookie(start));
    assert.equal(complete.status, 303);
    return takeCookie(complete);
  }
  let a = await login('tester-a');
  const b = await login('tester-b');
  const staffPath = '/admin/privacidade/';
  for (const path of [staffPath, '/privacidade/solicitacoes/', '/conta/seguranca/', '/conta/dispositivos/']) {
    assert.equal((await send(path, a)).headers.get('referrer-policy'), 'same-origin');
  }
  const staffLogin = { privacyStaff: 'yes' };
  assert.equal((await send('/api/auth/login', a, staffLogin, 'null')).status, 403);
  assert.equal((await send('/api/auth/login', a, staffLogin, 'https://other.example')).status, 403);
  const staffStart = await send('/api/auth/login', a, staffLogin);
  assert.equal(staffStart.status, 303);
  assert.equal(new URL(staffStart.headers.get('location')).origin, 'https://accounts.google.com');
  const staffComplete = await send('/api/auth/callback?neon_auth_session_verifier=tester-a', takeCookie(staffStart));
  assert.equal(staffComplete.headers.get('location'), staffPath);
  a = takeCookie(staffComplete);
  assert.equal((await send(staffPath, a)).status, 200);
  for (const path of ['termos', 'privacidade', 'feedback', 'privacidade/historico/desktop-1']) {
    const html = await readFile(new URL('../dist/' + path + '/index.html', import.meta.url), 'utf8');
    assert.match(html, /Streamer Space/);
  }
  assert.equal((await send('/conta/', a)).status, 302);

  const privacy = '/privacidade/solicitacoes/';
  const visit = await send(privacy);
  const guest = takeCookie(visit);
  const guestCsrf = await attr(visit, 'csrf');
  assert.ok(guestCsrf);
  const apply = await send(privacy, guest, { action: 'submit', csrf: guestCsrf, kind: 'access', contact: 'visitor@example.test', details: 'Pedido de um visitante fictício' });
  assert.equal(apply.status, 200, await apply.clone().text().then(html => html.match(/role="alert">([^<]+)/)?.[1]));
  const html = await apply.text();
  const protocol = html.match(/Protocolo <strong>([a-f0-9-]+)<\/strong>/)?.[1];
  const key = html.match(/Guarde a chave <strong>([A-Za-z0-9_-]+)<\/strong>/)?.[1];
  assert.ok(protocol && key);
  assert.equal((await send(privacy, guest, { action: 'track', csrf: guestCsrf, protocol, key: 'A'.repeat(43) })).status, 404);
  assert.match(await (await send(privacy, guest, { action: 'track', csrf: guestCsrf, protocol, key })).text(), /Recebida/);
  assert.equal((await send('/admin/privacidade/', b)).status, 404);
  assert.match(await (await send('/admin/privacidade/?protocolo=' + protocol, a)).text(), /visitante fictício/);
  const legacy = await handler(new Request(site + '/api/feedback', {
    method: 'POST', headers: { Origin: site, 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: 'other', subject: 'Privacidade LGPD', message: 'Pedido privado pelo formulário antigo' }),
  }), { ip: '192.0.2.26' });
  assert.equal(legacy.status, 200);
  assert.ok((await legacy.json()).receipt.receipt);

  const csrfA = await attr(await send(privacy, a), 'csrf');
  const deletion = { action: 'submit', csrf: csrfA, kind: 'deletion', confirm: 'yes' };
  assert.equal((await send(privacy, a, deletion, 'https://other.example')).status, 403);
  assert.equal((await send(privacy, a, deletion)).status, 200);
  assert.equal((await send(privacy, a, deletion)).status, 200);
  const pending = await db.query("SELECT id FROM ss_privacy_requests WHERE kind='deletion'");
  assert.equal(pending.rows.length, 1);
  const adminPath = '/admin/privacidade/?protocolo=' + pending.rows[0].id;
  const adminResponse = await send(adminPath, a);
  const action = { csrf: await attr(adminResponse.clone(), 'csrf'), version: await attr(adminResponse, 'version'),
    status: 'review', response: 'Em análise pela equipe.' };
  assert.equal((await send(adminPath, a, action)).status, 403);
  assert.equal((await send(adminPath, a, { ...action, verified: 'yes' })).status, 303);
  assert.match(await (await send(privacy, a)).text(), /Em análise pela equipe\./);
  assert.doesNotMatch(await (await send(privacy, b)).text(), /Em análise pela equipe\./);
  assert.equal((await db.query('SELECT plan FROM ss_checkout_leads WHERE account_id=$1', [idA])).rows.length, 1);

  const security = '/conta/seguranca/';
  const endpoint = '/api/account/privacy-export';
  const aForm = await attr(await send(security, a), 'csrf');
  const bForm = await attr(await send(security, b), 'csrf');
  const grant = () => send(security, a, { csrf: aForm }).then(res => attr(res, 'download'));
  const download = await grant();
  assert.ok(download);
  assert.equal((await send(endpoint, b, { csrf: bForm, download })).status, 410);
  const exported = await send(endpoint, a, { csrf: aForm, download });
  assert.equal(exported.status, 200);
  const content = await exported.text();
  assert.match(content, /Conta fictícia A/);
  assert.match(content, /Notebook A/);
  assert.equal(JSON.parse(content).subscription[0].status, 'active');
  assert.doesNotMatch(content, /Notebook B|Conta fictícia B|checkout_id|unsubscribe_token|refresh_hash|receipt_hash/);
  assert.equal((await send(endpoint, a, { csrf: aForm, download })).status, 410);
  const expired = await grant();
  await db.exec("UPDATE ss_privacy_downloads SET expires_at=now()-interval '1 second'");
  assert.equal((await send(endpoint, a, { csrf: aForm, download: expired })).status, 410);

  const devices = '/conta/dispositivos/';
  const deviceCsrf = await attr(await send(devices, a), 'csrf');
  assert.equal((await send(devices, a, { csrf: deviceCsrf, device: sidB, confirm: 'yes' })).status, 404);
  assert.equal((await send(devices, a, { csrf: deviceCsrf, device: 'all', confirm: 'yes' })).status, 303);
  assert.equal((await db.query("SELECT state FROM ss_device_codes WHERE device_hash='approved-code'")).rows[0].state, 'used');
  const refresh = refreshToken => handler(new Request(site + '/api/v1/account/device/refresh', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken }),
  }), { ip: '192.0.2.25' });
  assert.equal((await refresh(refreshA)).status, 401);
  assert.equal((await refresh(refreshB)).status, 200);
  const jwt = await issueDesktopToken(idA, signingKey, sidA);
  assert.equal((await handler(new Request(site + '/api/v1/account/me', {
    headers: { Authorization: 'Bearer ' + jwt },
  }), { ip: '192.0.2.25' })).status, 401);

  const rollback = await readFile(new URL('../db/rollback/019-privacy-requests.sql', import.meta.url), 'utf8');
  await assert.rejects(db.exec(rollback), /Preserve as solicitações/);
  await db.exec('ROLLBACK');
  const restored = await PGlite.create({ loadDataDir: await db.dumpDataDir() });
  t.after(() => restored.close());
  assert.equal((await restored.query('SELECT id FROM ss_privacy_requests WHERE id=$1', [protocol])).rows.length, 1);
  assert.deepEqual((await restored.query('SELECT id FROM ss_device_sessions')).rows, [{ id: sidB }]);
});
