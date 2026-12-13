import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { accountId, streamerIdentity } from '../src/lib/streamer-account.ts';
import { issueDesktopToken, signingKey } from '../src/lib/desktop-jwt.ts';
import { decideDevice, pollDevice, startDevice } from '../src/lib/device.ts';
import { getProfile } from '../src/lib/streamer-profile.ts';
import { accountPlan } from '../src/lib/account-plan.ts';
import { billingReference } from '../src/lib/test-billing.ts';

test('mesmo JWT acompanha ativação e cancelamento e isola o sandbox', async t => {
  const id = random();
  const env = { STREAMER_DEVICE_JWT_SECRET: random() };
  const auth = request(await issueDesktopToken(id, signingKey(env)));
  const url = new URL('http://localhost:4321/api/v1/account/me');
  const refresh = async () => accountPlan((await streamerIdentity(auth, env, true)).id, null, url, true);
  const config = { STREAMER_BILLING_SANDBOX: 'true', ABACATE_PAY_API_KEY: 'abc_dev_mock', ABACATE_MONTHLY_ID: 'prod_m', ABACATE_ANNUAL_ID: 'prod_a' };
  for (const [key, value] of Object.entries(config)) {
    const old = process.env[key];
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
    process.env[key] = value;
  }
  let status = 'PENDING';
  const externalId = billingReference(id, 'monthly');
  const api = t.mock.method(globalThis, 'fetch', async input => {
    const target = new URL(input);
    if (status === 'ERROR') throw Error('offline');
    if (target.pathname.endsWith('/checkouts/list')) {
      return Response.json({ data: target.searchParams.get('externalId') === externalId ? [{
        externalId, devMode: true, id: 'bill_test', amount: 2990, items: [{id:'prod_m',quantity:1}],
        url: 'https://app.abacatepay.com/test', status: status === 'PENDING' ? status : 'PAID',
      }] : [] });
    }
    return Response.json({ data: [{ checkoutId: 'bill_test', status, devMode: true }] });
  });
  assert.equal(await refresh(), 'free');
  status = 'ACTIVE';
  assert.equal(await refresh(), 'pro');
  assert.equal(await accountPlan(random(), null, url, true), 'free');
  status = 'CANCELLED';
  assert.equal(await refresh(), 'free');
  status = 'ERROR';
  assert.equal(await refresh(), null);
  const calls = api.mock.callCount();
  assert.equal(await accountPlan(id, { until: null }, url, true), 'pro');
  assert.equal(await accountPlan(id, undefined, url, false), null);
  assert.equal(await accountPlan(id, null, new URL('https://streamerspace.com.br'), true), 'free');
  assert.equal(api.mock.callCount(), calls);
});

const random = () => randomBytes(32).toString('hex');
const digest = value => createHash('sha256').update(value).digest('hex');
const request = token => new Request('http://localhost/api/v1/account/me', {
  headers: { Authorization: 'Bearer ' + token },
});

test('JWT mantém o ID canônico e expira em 15 minutos, sem dados do Google', async () => {
  const id = random();
  const issuer = 'https://auth.example';
  const env = { STREAMER_DEVICE_JWT_SECRET: random(),
    STREAMER_ACCOUNT_ALIASES: JSON.stringify({ [accountId(issuer, 'user', {})]: id }) };
  const token = await issueDesktopToken(accountId(issuer, 'user', env), signingKey(env));
  assert.equal(await streamerIdentity(request(token), env, false), null);
  const productionRequest = new Request('https://streamerspace.com.br/api/v1/account/me', request(token));
  assert.equal(await streamerIdentity(productionRequest, env, true), null);
  assert.equal(await streamerIdentity(new Request('https://preview.example/', request(token)), env, false), null);
  const identity = await streamerIdentity(request(token), env, true);
  assert.deepEqual(await streamerIdentity(productionRequest, env, false), identity);
  assert.equal(identity.id, id);
  assert.ok(Math.abs(identity.expiresAt - Date.now() - 900000) < 3000);
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
  assert.deepEqual(Object.keys(payload).sort(), ['aud','exp','iat','iss','sub']);
  assert.equal(await streamerIdentity(request(token), { STREAMER_DEVICE_JWT_SECRET: random() }, true), null);
  assert.equal(await streamerIdentity(request('opaque'), env), null);
});

test('Postgres: cadastro, perfil preservado, limite, recusa, validade e troca concorrente',
  { skip: process.env.TEST_DEVICE_DATABASE !== 'yes' }, async t => {
    const sql = neon(process.env.STREAMER_ACCOUNTS_DATABASE_URL);
    const ip = random();
    const id = random();
    const codes = [];
    t.after(async () => {
      await sql`DELETE FROM ss_device_codes WHERE device_hash=ANY(${codes})`;
      await sql`DELETE FROM ss_device_limits WHERE bucket=ANY(${['start:'+ip,'confirm:'+ip,'account:'+id,'poll:'+ip].map(digest)})`;
      await sql`DELETE FROM streamer_accounts WHERE id=${id}`;
    });
    const start = async () => {
      const res = await startDevice(ip);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('cache-control'), /no-store/);
      const data = await res.json();
      codes.push(digest(data.deviceCode));
    assert.match(data.userCode, /^[A-F0-9]{5}-[A-F0-9]{5}$/);
    assert.equal(data.expiresIn, 600);
    assert.equal(data.interval, 5);
      return data;
    };
    assert.equal((await getProfile(id, 'Teste')).display_name, 'Teste');
    assert.equal((await getProfile(id, 'Google')).display_name, 'Teste');
    const expired = await start();
    assert.equal((await pollDevice(ip, expired.deviceCode)).status, 202);
    assert.equal((await pollDevice(ip, expired.deviceCode)).status, 429);
    await sql`UPDATE ss_device_codes SET expires_at=now() WHERE device_hash=${codes[0]}`;
    assert.equal((await pollDevice(ip, expired.deviceCode)).status, 410);
    assert.equal(await decideDevice(ip, id, expired.userCode, true), 410);
    const denied = await start();
    assert.equal(await decideDevice(ip, id, denied.userCode, false), 200);
    assert.equal((await pollDevice(ip, denied.deviceCode)).status, 403);
    assert.equal((await pollDevice(ip, denied.deviceCode)).status, 410);
    const approved = await start();
    const decisions = await Promise.all([1,2].map(() => decideDevice(ip, id, approved.userCode, true)));
    assert.deepEqual(decisions.sort(), [200,410]);
    const responses = await Promise.all([1,2].map(() => pollDevice(ip, approved.deviceCode)));
    assert.deepEqual(responses.map(r => r.status).sort(), [200,410]);
    const { accessToken } = await responses.find(r => r.status === 200).json();
    assert.equal((await streamerIdentity(request(accessToken), process.env, true)).id, id);
    for (const status of [410,410,429]) assert.equal(await decideDevice(ip,id,'invalid',true), status);
    for (let attempt = 3; attempt < 20; attempt++) await start();
    assert.equal((await startDevice(ip)).status, 429);
  });
