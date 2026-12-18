import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { GET, POST } from '../src/pages/api/v1/account/referrals.ts';
import { deviceDb } from '../src/lib/device-sessions.ts';
import { issueDesktopToken, signingKey } from '../src/lib/desktop-jwt.ts';
import { creditReferral } from '../src/lib/referrals.ts';

function call(token, body) {
  const url = new URL('https://streamerspace.com.br/api/v1/account/referrals');
  const request = new Request(url, {
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
  });
  return (body ? POST : GET)({ request, url });
}

test('desktop exige Bearer válido para consultar e alterar indicações', async () => {
  for (const body of [undefined, {action:'redeem'}, {action:'link'}]) {
    const response = await call('invalid', body);
    assert.equal(response.status, 401);
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
});

test('indicações isoladas por sessão, vínculo, conversão, resgate único e revogação', {
  skip: process.env.TEST_REFERRALS !== 'yes'
}, async t => {
  const sql = deviceDb();
  assert.equal((await sql`SELECT current_setting('neon.branch_id') AS id`)[0].id,'br-misty-water-b64fycsc');
  Object.assign(process.env, {
    STRIPE_LIVE_SECRET_KEY:'sk_live_mock', STRIPE_LIVE_MONTHLY_PRICE_ID:'price_m', STRIPE_LIVE_ANNUAL_PRICE_ID:'price_y',
    STREAMER_BENEFITS_DATABASE_URL: process.env.STREAMER_ACCOUNTS_DATABASE_URL,
    STREAMER_DEVICE_JWT_SECRET: randomBytes(32).toString('hex')
  });
  const fetchOriginal = globalThis.fetch;
  t.mock.method(globalThis,'fetch',(input,options) => {
    assert.ok(!String(input).includes('stripe.com'));
    return fetchOriginal(input,options);
  });
  const [owner,buyer] = Array.from({length:2},()=>randomBytes(32).toString('hex'));
  const campaign = randomUUID();
  t.after(async () => {
    await sql.transaction([
      sql`DELETE FROM ss_referrals WHERE buyer=${buyer}`,
      sql`DELETE FROM ss_referral_campaigns WHERE id=${campaign}`,
      sql`DELETE FROM ss_affiliates WHERE account_id IN (${owner},${buyer})`,
      sql`DELETE FROM ss_device_sessions WHERE account_id IN (${owner},${buyer})`,
      sql`DELETE FROM streamer_accounts WHERE id IN (${owner},${buyer})`
    ]);
  });
  async function session(id) {
    const sid = randomUUID();
    await sql.transaction([
      sql`INSERT INTO streamer_accounts(id,display_name) VALUES(${id},'Desktop test')`,
      sql`INSERT INTO ss_device_sessions(id,account_id,refresh_hash,expires_at)
        VALUES(${sid},${id},${randomBytes(32).toString('hex')},now()+interval '2 minutes')`
    ]);
    return issueDesktopToken(id,signingKey(),sid);
  }
  const a = await session(owner), b = await session(buyer);
  const read = async token => (await call(token)).json();
  const {code,link} = await read(a);
  assert.match(code,/^[A-F0-9]{12}$/);
  assert.equal(link,'https://streamerspace.com.br/?ref='+code);
  assert.equal((await call(a,{action:'start'})).status,400);
  assert.equal((await call(b,{action:'link',code:'bad'})).status,400);
  assert.equal((await call(a,{action:'link',code})).status,409);
  assert.equal((await call(b,{action:'link',code:code.toLowerCase()})).status,200);
  assert.equal((await read(b)).appliedCode,code);
  assert.equal((await read(a)).registrations,1);
  await sql`INSERT INTO ss_referral_campaigns(id,name,days,stopped_at) VALUES(${campaign},'Test',5,now())`;
  await creditReferral(buyer,'cs_test_'+buyer,campaign);
  const summary = await read(a);
  assert.equal(summary.subscribers,1);
  assert.equal(summary.availableDays,5);
  assert.equal((await read(b)).referralConverted,true);
  assert.equal((await call(a,{action:'redeem'})).status,200);
  assert.equal((await call(a,{action:'redeem'})).status,409);
  const after = await read(a);
  assert.equal(after.availableDays,0);
  assert.equal(after.earnedDays,5);
  assert.ok(Date.parse(after.proUntil)>Date.now());
  await sql`DELETE FROM ss_device_sessions WHERE account_id=${owner}`;
  assert.equal((await call(a)).status,401);
});
