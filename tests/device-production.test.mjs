import { deviceDatabase, deviceResponse } from './device-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { issueDesktopToken } from '../src/lib/desktop-jwt.ts';

test('build Netlify habilita o dispositivo somente no domínio oficial', {
  skip: process.env.TEST_DEVICE_BUILD !== 'yes',
}, async t => {
  delete process.env.STREAMER_BENEFITS_DATABASE_URL;
  delete process.env.STREAMER_ACCOUNTS_DATABASE_URL;
  delete process.env.STREAMER_DEVICE_JWT_SECRET;
  const { createHandler } = await import('../.netlify/build/entry.mjs');
  const handler = createHandler({});
  const official = 'https://streamerspace.com.br';
  const send = (origin, path, options) =>
    handler(new Request(origin + path, options), { ip: '192.0.2.1' });
  const page = '/conta/desktop/';
  const start = '/api/v1/account/device/start';
  const token = '/api/v1/account/device/token';
  const refresh = '/api/v1/account/device/refresh';
  const me = '/api/v1/account/me';
  const post = { method: 'POST' };
  for (const [path, options] of [[page], [start, post], [token, post], [refresh, post]]) {
    const response = await send('http://127.0.0.1', path, options);
    assert.equal(response.status, 404);
    assert.match(response.headers.get('cache-control'), /no-store/);
  }

  const activation = await send(official, page);
  assert.equal(activation.status, 200);
  assert.match(await activation.text(), /Continuar com Google/);
  assert.match(activation.headers.get('cache-control'), /no-store/);
  assert.equal((await send(official, start, post)).status, 503);
  assert.equal((await send(official, token, { ...post, body: '{}' })).status, 400);
  const invalid = await send(official, refresh, { ...post, body: '{}' });
  assert.equal(invalid.status, 401);
  assert.equal(invalid.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await invalid.json(), {});
  const unavailable = await send(official, refresh, {
    ...post, body: JSON.stringify({ refreshToken: randomBytes(32).toString('base64url') }),
  });
  assert.equal(unavailable.status, 503);
  assert.ok(unavailable.headers.get('retry-after'));

  const key = randomBytes(32);
  process.env.STREAMER_DEVICE_JWT_SECRET = key.toString('hex');
  const sid = crypto.randomUUID();
  process.env.STREAMER_ACCOUNTS_DATABASE_URL = deviceDatabase;
  t.mock.method(globalThis,'fetch',async (_,options)=>{
    const {query} = JSON.parse(options.body);
    if (/FROM (ss_tiktok_live|ss_affiliates|streamer_accounts)\b/.test(query)) return Response.json({fields:[],rows:[]});
    return deviceResponse(options,'c'.repeat(64),sid);
  });
  const accessToken = await issueDesktopToken('c'.repeat(64), key, sid);
  const bearer = { headers: { Authorization: 'Bearer ' + accessToken } };
  assert.equal((await send('http://127.0.0.1', me, bearer)).status, 401);
  const response = await send(official, me, bearer);
  assert.equal(response.status, 200);
  const { account } = await response.json();
  assert.equal(account.id, 'c'.repeat(64));
  assert.ok(Math.abs(account.expiresAt - Date.now() - 900_000) < 3_000);
  assert.equal(account.plan, 'free');
  assert.equal(account.email, null);
  assert.equal(account.createdAt, null);
});
