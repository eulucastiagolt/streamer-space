// node --env-file=.env.local tests/device-page.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dev } from 'astro';
import { neon } from '@neondatabase/serverless';
import { accountId, webAccountIssuer } from '../src/lib/streamer-account.ts';
import { deviceHash } from '../src/lib/device-sessions.ts';

const sql = neon(process.env.STREAMER_ACCOUNTS_DATABASE_URL);
const [branch] = await sql.query("select current_setting('neon.branch_id') as id");
assert.equal(branch.id, 'br-misty-water-b64fycsc');
const subject = randomUUID();
const id = accountId(webAccountIssuer(), subject);
const realFetch = globalThis.fetch;
const hashes = [];
const verifier = randomUUID();
const authFetch = async (url, options) => {

  if (String(url).endsWith('/sign-in/social')) {
    assert.equal(JSON.parse(options.body).provider, 'google');
    assert.ok(!options.body.includes('user_code'));
    return Response.json({ url: 'https://accounts.google.com/' }, {
      headers: { 'Set-Cookie': '__Secure-neon-auth.session_challenge=test' },
    });
  }
  if (new URL(url).searchParams.get('neon_auth_session_verifier') !== verifier &&
      options.headers.Cookie !== '__Secure-neon-auth.session_token=' + verifier) return new Response(null, {status:401});
  return Response.json({
    user: { id: subject, name: 'Desktop Test', email: subject + '@example.invalid', emailVerified: true },
    session: { userId: subject, expiresAt: new Date(Date.now() + 60000) },
  }, { headers: { 'Set-Cookie': '__Secure-neon-auth.session_token=' + verifier } });
};

const server = await dev({
  vite: { plugins: [{
    name: 'device-test-auth',
    enforce: 'pre',
    transform(source, path) {
      if (!path.endsWith('/lib/streamer-web-login.ts')) return;
      return source + `
import assert from 'node:assert/strict';
        const verifier = '${verifier}';
        const subject = '${subject}';
        const fetch = ${authFetch.toString()};`;
    },
  }] },
  server: { host: '127.0.0.1', port: 4387 }, logLevel: 'error' });
const origin = 'http://127.0.0.1:' + server.address.port;
const page = '/conta/desktop/';
const api = '/api/v1/account/device/';
let cookie = '';
async function web(path, fields) {
  const response = await realFetch(origin + path, {
    redirect: 'manual', headers: { origin, cookie },
    ...(fields && {method:'POST', body:new URLSearchParams(fields)}),
  });
  for (const value of response.headers.getSetCookie()) cookie = value.split(';')[0];
  return response;
}
async function start() {
  const response = await realFetch(origin + api + 'start', {method:'POST'});
  assert.equal(response.status, 200);
  const data = await response.json();
  hashes.push(deviceHash(data.deviceCode));
  return data;
}
const poll = deviceCode => realFetch(origin + api + 'token', {
  method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({deviceCode}),
});
const csrf = html => html.match(/name="csrf" value="([^"]+)"/)?.[1];
try {
  const {userCode, deviceCode, interval} = await start();
  const link = page + '?user_code=' + userCode;
  const guest = await (await web(link)).text();
  assert.equal(guest.split('name="user_code" value="' + userCode + '"').length, 3);
  assert.ok(!csrf(guest));
  const login = await web('/api/auth/login', {desktop:'yes', user_code:userCode});
  assert.ok(login.headers.get('location') === 'https://accounts.google.com/');
  const callback = await web('/api/auth/callback?neon_auth_session_verifier=' + verifier);
  assert.equal(callback.headers.get('location'), link);
  const signed = await (await web(link)).text();
  assert.ok(signed.includes('name="code" value="' + userCode + '"'));
  assert.ok(csrf(signed));
  assert.equal((await poll(deviceCode)).status, 202);
  const approve = await web(page, {csrf:csrf(signed), code:userCode, decision:'approve'});
  assert.equal(approve.status, 303);
  await new Promise(resolve => setTimeout(resolve, interval * 1000));
  const token = await poll(deviceCode);
  assert.equal(token.status, 200);
  assert.ok((await token.json()).accessToken);
  assert.equal((await poll(deviceCode)).status, 410);
  const devices = '/conta/dispositivos/';
  const list = await (await web(devices)).text();
  assert.ok(!list.includes('name="code"') && list.includes('Revogar acesso'));
  const device = list.match(/name="device" value="([^"]+)"/)?.[1];
  assert.ok(device && csrf(list));
  assert.equal((await web(devices, {device, csrf:'invalid'})).status, 403);
  assert.equal((await web(devices, {device, csrf:csrf(list)})).status, 303);
  assert.ok((await (await web(devices)).text()).includes('Nenhum dispositivo conectado'));
  const manual = await (await web(page)).text();
  assert.ok(!manual.includes('Revogar acesso'));
  assert.ok(csrf(manual) && manual.includes('name="code"') && !manual.includes('name="code" value="' + userCode));
  const submit = (code, decision='approve') => web(page, {csrf:csrf(manual), code, decision});
  assert.equal((await submit(userCode)).status, 410);
  const bad = await (await web(page + '?user_code=' + deviceCode)).text();
  assert.ok(!bad.includes(deviceCode) && bad.includes('role="alert"'));
  assert.equal((await submit('invalid')).status, 410);
  const expired = await start();
  await sql`UPDATE ss_device_codes SET expires_at=now() WHERE device_hash=${deviceHash(expired.deviceCode)}`;
  assert.equal((await submit(expired.userCode)).status, 410);
  const refused = await start();
  assert.equal((await submit(refused.userCode, 'deny')).status, 303);
  assert.equal((await poll(refused.deviceCode)).status, 403);
  console.log('Desktop flow OK');
} finally {
  await server.stop();

  await sql`DELETE FROM ss_device_codes WHERE device_hash=ANY(${hashes})`;
  await sql`DELETE FROM streamer_accounts WHERE id=${id}`;
}
