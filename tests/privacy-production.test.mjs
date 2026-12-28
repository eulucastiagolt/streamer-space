import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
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
    RESEND_API_KEY: 'resend-fixture',
    RESEND_FROM_EMAIL: 'teste@example.test',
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
    '018-api-account-usage.sql', '019-privacy-requests.sql', '020-email-notifications.sql', '021-email-template-delete.sql',
    '024-referrals.sql', '028-tiktok-live.sql', '032-partner-program.sql', '033-end-partner-program.sql', '038-pro-trials.sql',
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
  const sentEmails = [];
  const unavailableAccounts = new Set();
  const expiredAccounts = new Set();
  const requestedEmailKeys = [];
  const createdAt = new Map();
  const authIdentity = id => ({
    user: { id, name: id === 'tester-a' ? nameA : nameB, email: id + '@example.test',
      emailVerified: id !== 'tester-unverified', createdAt: createdAt.get(id) ?? '2020-01-01T00:00:00.000Z' },
    session: { userId: id, expiresAt: new Date(Date.now() + 3600000).toISOString() },
  });
  let showTrial = false;
  const sqlResult = async (connection, { query, params }) => {
    const result = await connection.query(query, params);
    if (showTrial && query.includes('ss_trial_state')) result.rows[0].result = { status: 200, enabled: true, verified: false };
    return {
      fields: result.fields.map(({ name, dataTypeID }) => ({ name, dataTypeID })),
      rows: result.rows.map(row => result.fields.map(({ name }) => {
        const value = row[name];
        if (value === null) return null;
        if (value instanceof Date) return value.toISOString();
        if (value === true) return 't';
        if (value === false) return 'f';
        if (typeof value === 'object') return JSON.stringify(value);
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
    if (url.href === 'https://api.resend.com/emails') {
      const key = init.headers['Idempotency-Key'];
      requestedEmailKeys.push(key);
      if (!sentEmails.some(mail => mail.key === key)) sentEmails.push({ ...JSON.parse(init.body), key });
      return Response.json({ id: 'fake-mail' });
    }
    if (url.origin === 'https://api.stripe.com') {
      if (url.pathname === '/v1/promotion_codes') {
        const code = url.searchParams.get('code');
        return Response.json({ has_more: false, data: code === 'DISCOUNT20' ? [{
          id: 'promo_discount20', active: true, code, customer: null,
          expires_at: null, max_redemptions: null, times_redeemed: 0,
          promotion: { type: 'coupon', coupon: 'ss_discount20' }, metadata: { ss_subscription_coupon: '1' },
        }] : [] });
      }
      if (url.pathname === '/v1/coupons/ss_discount20') {
        return Response.json({ valid: true, duration: 'once', percent_off: 20 });
      }
      if (url.pathname === '/v1/customers' && init.method === 'POST') {
        const reference = init.body.get('metadata[streamer_account]');
        assert.equal(reference, billingReference(idB));
        return Response.json({ id: 'cus_FixtureB', livemode: true, metadata: { streamer_account: reference } });
      }
      if (url.pathname === '/v1/prices/price_fixtureannual') {
        return Response.json({ id: 'price_fixtureannual', livemode: true, active: true,
          currency: 'brl', unit_amount: 49900, recurring: { interval: 'year', interval_count: 1 } });
      }
      if (url.pathname === '/v1/checkout/sessions' && init.method === 'POST') {
        assert.equal(init.body.get('line_items[0][price]'), 'price_fixtureannual');
        assert.equal(init.body.get('discounts[0][promotion_code]'), 'promo_discount20');
        assert.equal(init.body.get('metadata[ss_campaign]'), 'none');
        return Response.json({
          id: 'cs_live_fixtureB', livemode: true, mode: 'subscription', client_reference_id: billingReference(idB),
          customer: 'cus_FixtureB', currency: 'brl', amount_subtotal: 49900, amount_total: 39920, status: 'open',
          metadata: { streamer_price: 'price_fixtureannual', ss_promotion: 'promo_discount20' },
          success_url: site + '/conta/faturamento/', url: 'https://checkout.stripe.com/c/pay/fixtureB',
        });
      }
      assert.equal(init.method, 'GET');
      assert.equal(url.pathname, '/v1/checkout/sessions');
      const legacy = url.searchParams.get('customer') === 'cus_FixtureB';
      if (!legacy) assert.equal(url.searchParams.get('customer'), 'cus_FixtureA');
      const amount = legacy ? 2990 : 4990;
      const price = legacy ? 'price_oldmonthly' : 'price_fixturemonthly';
      return Response.json({ has_more: false, data: [{
        id: 'cs_live_fixture', livemode: true, mode: 'subscription', client_reference_id: billingReference(legacy ? idB : idA),
        customer: legacy ? 'cus_FixtureB' : 'cus_FixtureA', currency: 'brl', amount_total: amount, status: 'complete', payment_status: 'paid',
        metadata: { streamer_price: price },
        subscription: { id: 'sub_FixtureA', livemode: true, status: 'active', cancel_at_period_end: false,
          items: { has_more: false, data: [{ quantity: 1, current_period_end: Math.floor(Date.now()/1000) + 86400,
            price: { id: price, livemode: true, currency: 'brl', unit_amount: amount,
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
      assert.ok(['tester-a', 'tester-b', 'tester-new', 'tester-unverified'].includes(id));
      const identity = id === 'tester-new' ? {} : authIdentity(id);
      return Response.json(identity, { headers: { 'Set-Cookie': '__Secure-neon-auth.session_token=' + id + '; Secure; HttpOnly' } });
    }
    if (url.href === auth + '/get-session') {
      const id = init.headers.Cookie.split('=')[1];
      if (unavailableAccounts.has(id)) return new Response(null, { status: 503 });
      if (expiredAccounts.has(id)) return Response.json(null);
      return Response.json(authIdentity(id));
    }
    assert.fail('Chamada externa inesperada: ' + url.origin);
  });

  const packaged = await mkdtemp(join(tmpdir(), 'streamer-netlify-'));
  t.after(() => rm(packaged, { recursive: true, force: true }));
  await cp(new URL('../.netlify/v1/functions/ssr/', import.meta.url), packaged, { recursive: true });
  const { Client } = await import(pathToFileURL(join(packaged, 'node_modules/@neondatabase/serverless/index.mjs')).href);
  t.mock.method(Client.prototype, 'connect', async () => {});
  t.mock.method(Client.prototype, 'end', async () => {});
  t.mock.method(Client.prototype, 'query', async (q, p) => db.query(q, p));
  const { default: handler } = await import(pathToFileURL(join(packaged, 'ssr.mjs')).href);
  assert.equal((await handler(new Request(site + '/conta/confirmar/'), { ip: '192.0.2.25' })).status, 200);
  assert.equal((await handler(new Request(site + '/api/auth/me'), { ip: '192.0.2.25' })).status, 200);
  const takeCookie = res => res.headers.get('set-cookie').split(';')[0];
  const attr = async (res, name) => (await res.text()).match(new RegExp('name="' + name + '" value="([^"]+)"'))?.[1];
  const send = (path, cookie = '', form, origin = site, headers = {}) => handler(new Request(site + path, {
    method: form ? 'POST' : 'GET', headers: { Cookie: cookie, Origin: origin, ...headers },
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
  showTrial = true;
  const trialToken = async cookie => {
    const response = await send('/conta/faturamento/', cookie);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes('</html>'));
    const token = html.match(/action="\/api\/account\/trial"[^>]*>\s*<input[^>]*name="csrf" value="([^"]+)"/)?.[1];
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    return token;
  };
  const csrfB = await trialToken(b);
  assert.equal(await trialToken(b), csrfB);
  assert.notEqual(await trialToken(a), csrfB);
  assert.equal((await send('/api/account/trial', a, { csrf: csrfB })).status, 403);
  showTrial = false;
  const eventPage = await send('/admin/emails/eventos/', a);
  assert.equal(eventPage.status, 200);
  assert.match(await eventPage.text(), /\/admin\/emails\/templates\/\?evento=account\.welcome/);
  const preset = await send('/admin/emails/templates/?evento=account.welcome', a);
  assert.equal(preset.status, 200);
  assert.match(await preset.text(), /Boas-vindas ao Streamer Space/);

  const welcomeId = randomUUID();
  const welcome = { subject: 'Boas-vindas', preview: 'Sua conta está pronta', title: 'Bem-vindo',
    message: 'Conheça sua conta.', button: 'Abrir perfil', note: '' };
  await db.query('INSERT INTO ss_email_templates (id,name,kind,content) VALUES ($1,$2,$3,$4)',
    [welcomeId, 'Boas-vindas', 'transactional', JSON.stringify(welcome)]);
  const publishedWelcome = await send('/api/admin/emails', a, { action: 'publish', event: 'account.welcome', id: welcomeId });
  assert.equal(publishedWelcome.headers.get('location'), '/admin/emails/eventos/?resultado=published');
  await login('tester-b');
  assert.equal(sentEmails.length, 0);

  const firstStart = await send('/api/auth/login', '', {});
  const concurrentStart = await send('/api/auth/login', '', {});
  const unverifiedStart = await send('/api/auth/login', '', {});
  const signupTime = new Date().toISOString();
  createdAt.set('tester-new', signupTime);
  createdAt.set('tester-unverified', signupTime);
  for (const [id, start] of [['tester-new', firstStart], ['tester-new', concurrentStart], ['tester-unverified', unverifiedStart]]) {
    const complete = await send('/api/auth/callback?neon_auth_session_verifier=' + id, takeCookie(start));
    assert.equal(complete.headers.get('location'), '/conta/perfil/?sessao=iniciada');
  }
  const welcomeKey = 'account.welcome/' + hash(accountId(auth, 'tester-new'));
  assert.deepEqual(requestedEmailKeys, [welcomeKey, welcomeKey]);
  assert.equal(sentEmails.length, 1);
  assert.deepEqual(sentEmails[0].to, ['tester-new@example.test']);
  assert.equal(sentEmails[0].subject, 'Boas-vindas');
  assert.ok(sentEmails[0].text.includes(site + '/conta/perfil/'));
  sentEmails.length = 0;

  const editor = '/admin/emails/templates/?evento=account.welcome';
  const formHeaders = { 'X-Session-Form': '1', 'X-Form-Account': idA, Accept: 'application/json' };
  const manage = fields => send('/api/admin/emails', a, fields, site, formHeaders);
  const { version } = (await db.query('SELECT updated_at::text AS version FROM ss_email_templates WHERE id=$1', [welcomeId])).rows[0];
  const remove = { action: 'delete', confirm: 'yes', id: welcomeId, version };
  assert.equal((await manage(remove)).status, 409);
  const copy = await (await manage({ action: 'duplicate', id: welcomeId, version, name: 'Cópia' })).json();
  assert.notEqual(copy.id, welcomeId);
  assert.equal(copy.name, 'Cópia');
  assert.equal((await manage({ action: 'rename', id: copy.id, version: copy.version, name: ' ' })).status, 400);
  const renamed = await (await manage({ action: 'rename', id: copy.id, version: copy.version, name: 'Novo nome' })).json();
  assert.equal(renamed.name, 'Novo nome');
  assert.equal((await manage({ ...remove, id: copy.id, version: copy.version })).status, 409);
  assert.equal((await manage({ ...remove, ...renamed, confirm: '' })).status, 400);
  assert.deepEqual((await db.query('SELECT content FROM ss_email_templates WHERE id=$1', [copy.id])).rows[0].content, welcome);
  assert.deepEqual(await (await manage({ ...remove, ...renamed })).json(), { id: copy.id });
  assert.equal((await db.query('SELECT id FROM ss_email_templates WHERE id=$1', [copy.id])).rows.length, 0);
  assert.equal((await db.query('SELECT template_id FROM ss_email_events WHERE event_key=$1', ['account.welcome'])).rows[0].template_id, welcomeId);
  const templateDraft = { action: 'save', kind: 'transactional', name: 'Rascunho preservado', ...welcome };
  const time = Date.now();
  const clock = t.mock.method(Date, 'now', () => time + 16 * 60_000);
  try {
    const saved = await send('/api/admin/emails', a, templateDraft, site, formHeaders);
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).result, 'saved');

    const oldProfileCsrf = await attr(await send('/conta/perfil/', a), 'csrf');
    assert.ok(oldProfileCsrf);
    const update = { csrf: oldProfileCsrf, nome: nameA };
    assert.equal((await send('/api/account/profile?acao=nome', a, { ...update, csrf: 'expirado' }, site, formHeaders)).status, 419);
    assert.equal((await send('/api/account/profile?acao=nome', a, update, site, formHeaders)).status, 200);

    assert.equal((await manage(remove)).status, 428);
    const sensitive = await send('/api/admin/emails', a, { action: 'campaign-send', confirm: 'yes' }, site, formHeaders);
    assert.equal(sensitive.status, 428);
    assert.equal((await send('/api/admin/emails', b, templateDraft, site, formHeaders)).status, 412);
    assert.equal((await send('/api/admin/emails', a, templateDraft, 'https://other.example', formHeaders)).status, 403);
    expiredAccounts.add('tester-a');
    assert.equal((await send('/api/admin/emails', a, templateDraft, site, formHeaders)).status, 401);
    expiredAccounts.delete('tester-a');
    unavailableAccounts.add('tester-a');
    assert.equal((await send('/api/admin/emails', a, templateDraft, site, formHeaders)).status, 503);
    unavailableAccounts.delete('tester-a');
  } finally {
    clock.mock.restore();
  }

  const confirm = new URL('/conta/confirmar/', site);
  confirm.searchParams.set('voltar', editor);
  confirm.searchParams.set('aba', '1');
  assert.equal(await attr(await send(confirm.pathname + confirm.search, a), 'returnTo'), editor);
  const startDraftConfirmation = await send('/api/auth/login', a, { returnTo: editor, returnToTab: 'yes' });
  const resumeDraft = await send('/api/auth/callback?neon_auth_session_verifier=tester-a', takeCookie(startDraftConfirmation));
  assert.equal(resumeDraft.headers.get('location'), confirm.pathname + confirm.search + '&concluido=1');
  a = takeCookie(resumeDraft);
  assert.match(await (await send(resumeDraft.headers.get('location'), a)).text(), /Acesso confirmado/);

  const direct = await send('/api/auth/login', a, { returnTo: editor });
  const directReturn = await send('/api/auth/callback?neon_auth_session_verifier=tester-a', takeCookie(direct));
  assert.equal(directReturn.headers.get('location'), editor);
  a = takeCookie(directReturn);
  const external = await send('/api/auth/login', '', { returnTo: '//outro.example/admin/' });
  const externalReturn = await send('/api/auth/callback?neon_auth_session_verifier=tester-b', takeCookie(external));
  assert.equal(externalReturn.headers.get('location'), '/conta/perfil/?sessao=iniciada');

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
  const templateId = randomUUID();
  const template = {
    subject: 'Seus dispositivos foram desconectados',
    preview: 'Confira suas conexões.',
    title: 'Dispositivos desconectados',
    message: 'A desconexão foi concluída.',
    button: 'Ver dispositivos',
    note: '',
  };
  await db.query('INSERT INTO ss_email_templates (id,name,kind,content) VALUES ($1,$2,$3,$4)',
    [templateId, 'Desconexão', 'transactional', JSON.stringify(template)]);
  const published = await send('/api/admin/emails', a, { action: 'publish', event: 'devices.disconnected', id: templateId });
  assert.equal(published.headers.get('location'), '/admin/emails/eventos/?resultado=published');
  const deviceCsrf = await attr(await send(devices, a), 'csrf');
  assert.equal((await send(devices, a, { csrf: deviceCsrf, device: sidB, confirm: 'yes' })).status, 404);
  assert.equal(sentEmails.length, 0);
  const disconnectAll = { csrf: deviceCsrf, device: 'all', confirm: 'yes' };
  assert.equal((await send(devices, a, disconnectAll)).status, 303);
  assert.equal((await send(devices, a, disconnectAll)).status, 303);
  assert.equal(sentEmails.length, 1);
  assert.deepEqual(sentEmails[0].to, ['tester-a@example.test']);
  assert.equal(sentEmails[0].subject, template.subject);
  assert.equal(sentEmails[0].key, 'devices.disconnected/' + hash(sidA));
  assert.ok(sentEmails[0].text.includes(site + devices));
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

  process.env.STREAMER_BILLING_LIVE = 'true';
  const billingPath = '/conta/faturamento/';
  const couponEndpoint = '/api/account/benefits';
  const couponForm = { action: 'applyCoupon', coupon: 'DISCOUNT20', referral: 'ABCDEF123456' };
  const applied = await send(couponEndpoint, b, couponForm);
  assert.equal(applied.status, 303);
  assert.equal(applied.headers.get('location'), billingPath + '?indicacao=ABCDEF123456');
  const offer = applied.headers.getSetCookie().find(value => value.startsWith('ss_subscription_offer=DISCOUNT20;'));
  const billingPage = await send(applied.headers.get('location'), b + '; ' + offer.split(';')[0]);
  assert.equal(billingPage.status, 200);
  const billingHtml = await billingPage.text();
  assert.equal([...billingHtml.matchAll(/<input\b[^>]*name="coupon"/g)].length, 1);
  assert.equal([...billingHtml.matchAll(/<input\b[^>]*name="referral"/g)].length, 1);
  assert.doesNotMatch(billingHtml, /<dialog\b[^>]*id="recommend"/);
  assert.ok(billingHtml.indexOf('name="referral"') < billingHtml.indexOf('class="offers"'));
  assert.equal([...billingHtml.matchAll(/form="subscribe-form" name="plan"/g)].length, 2);
  assert.match(billingHtml, /399,20/);

  await db.query('INSERT INTO ss_affiliates(account_id,code) VALUES ($1,$2)', [idA, couponForm.referral]);
  const checkout = await send('/api/account/subscribe', b, { ...couponForm, plan: 'annual' });
  assert.equal(checkout.status, 303);
  assert.equal(checkout.headers.get('location'), 'https://checkout.stripe.com/c/pay/fixtureB');
  assert.equal((await db.query('SELECT affiliate FROM ss_referrals WHERE buyer=$1', [idB])).rows[0].affiliate, idA);

  const benefitCode = 'FREE-PRO';
  await db.query(`INSERT INTO ss_passes(kind,digest,label,days,max_uses,expires_at)
    VALUES ('Cupom',$1,$2,30,1,now()+interval '1 day')`, [hash(benefitCode), benefitCode]);
  const redeemed = await send(couponEndpoint, b, { action: 'applyCoupon', coupon: benefitCode });
  assert.equal(redeemed.headers.get('location'), billingPath + '?beneficio=ok');
  assert.equal((await db.query('SELECT count(*)::int AS count FROM ss_grants WHERE account_id=$1', [idB])).rows[0].count, 1);

  process.env.STRIPE_LIVE_LEGACY_MONTHLY_PRICE_ID = 'price_oldmonthly';
  const combined = await (await send(billingPath, b)).text();
  assert.ok(combined.includes('A assinatura permanece separada deste benefício.'));
  assert.ok(!combined.includes('Não foi possível consultar cobranças'));

  const rollback = await readFile(new URL('../db/rollback/019-privacy-requests.sql', import.meta.url), 'utf8');
  await assert.rejects(db.exec(rollback), /Preserve as solicitações/);
  await db.exec('ROLLBACK');
  const restored = await PGlite.create({ loadDataDir: await db.dumpDataDir() });
  t.after(() => restored.close());
  assert.equal((await restored.query('SELECT id FROM ss_privacy_requests WHERE id=$1', [protocol])).rows.length, 1);
  assert.deepEqual((await restored.query('SELECT id FROM ss_device_sessions')).rows, [{ id: sidB }]);
});
