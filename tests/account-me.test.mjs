import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { issueDesktopToken } from '../src/lib/desktop-jwt.ts';
import { billingReference } from '../src/lib/billing.ts';
import { deviceDatabase } from './device-fixture.mjs';

test(
  'Desktop alterna contas sem transferir plano ou confundir cobrança com autenticação',
  { skip: process.env.TEST_DEVICE_BUILD !== 'yes' },
  async (t) => {
    const key = randomBytes(32);
    Object.assign(process.env, {
      STREAMER_DEVICE_JWT_SECRET: key.toString('hex'),
      STREAMER_ACCOUNTS_DATABASE_URL: deviceDatabase,
      STREAMER_WEB_AUTH_ISSUER: 'https://issuer.test',
      STRIPE_LIVE_SECRET_KEY: 'sk_live_fixture',
      STRIPE_LIVE_MONTHLY_PRICE_ID: 'price_month',
      STRIPE_LIVE_ANNUAL_PRICE_ID: 'price_year',
    });
    delete process.env.STREAMER_BENEFITS_DATABASE_URL;
    delete process.env.STREAMER_ACCOUNT_ALIASES;
    const { createHandler } = await import('../.netlify/build/entry.mjs');
    const handler = createHandler({});
    const url = new URL('https://streamerspace.com.br/api/v1/account/me');
    const server = createServer(async (req, res) => {
      const response = await handler(new Request(url, { headers: req.headers }), { ip: '192.0.2.1' });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const send = globalThis.fetch;
    const sessions = new Map();
    const logs = t.mock.method(console, 'error', () => {});
    let failure;
    const paid = 'a'.repeat(64);
    const free = 'b'.repeat(64);
    const trial = 'c'.repeat(64);
    const legacyTrial = 'e'.repeat(64);
    const trialEnd = Date.now() + 72 * 3600000;
    const end = Math.floor(Date.now() / 1000) + 3600;
    const fresh = 'd'.repeat(64);
    const row = (name, value, type = 25) => Response.json({ fields: [{ name, dataTypeID: type }], rows: [[value]] });
    t.mock.method(globalThis, 'fetch', async (input, options) => {
      if (String(input).startsWith('https://api.stripe.com/')) {
        if (failure === 'stripe') return new Response(null, { status: 502 });
        if (String(input).endsWith('/invoices/create_preview')) {
          assert.equal(options.body.get('subscription'), 'sub_test');
          assert.equal(options.body.get('customer'), 'cus_test');
          if (failure === 'preview') return new Response(null, { status: 502 });
          return Response.json({
            customer: failure === 'other' ? 'cus_other' : 'cus_test',
            livemode: true,
            parent: { subscription_details: { subscription: 'sub_test' } },
            collection_method: 'charge_automatically',
            next_payment_attempt: failure === 'unknown' ? null : end + 60,
            currency: 'brl',
            amount_due: 3900,
          });
        }
        const price = {
          id: 'price_month',
          livemode: true,
          currency: 'brl',
          unit_amount: 4990,
          recurring: { interval: 'month', interval_count: 1 },
        };
        return Response.json({
          has_more: false,
          data: [
            {
              id: 'cs_live_fixture',
              customer: 'cus_test',
              client_reference_id: billingReference(paid),
              livemode: true,
              mode: 'subscription',
              currency: 'brl',
              amount_total: 4990,
              status: 'complete',
              payment_status: 'paid',
              metadata: { streamer_price: failure === 'checkout' ? 'price_unknown' : price.id },
              subscription: {
                id: 'sub_test',
                livemode: true,
                status: 'active',
                cancel_at_period_end: failure === 'cancel',
                collection_method: 'charge_automatically',
                items: {
                  has_more: false,
                  data: [{ quantity: 1, price, current_period_end: end }],
                },
              },
            },
          ],
        });
      }
      const { query, params } = JSON.parse(options.body);
      const empty = Response.json({ fields: [], rows: [] });
      if (query.includes('FROM ss_device_sessions'))
        return sessions.get(params[0]) === params[1] ? row('ok', '1') : empty;
      if (query.includes('FROM ss_stripe_customers') && params[0] === paid) return row('customer_id', 'cus_test');
      if (query.includes('ss_device_limits') && failure === 'activation')
        return Response.json({ message: 'private@example.test', code: '40001' }, { status: 400 });
      if (query.includes('ss_trial_state')) {
        if (failure === 'db') return Response.json({ message: 'private@example.test', code: '42501' }, { status: 400 });
        const state = {
          status: sessions.get(params[6]) === params[0] && failure !== 'revoked' ? 200 : 401,
          legacy: params[0] === free || params[0] === legacyTrial,
        };
        if (params[0] === trial || params[0] === legacyTrial) state.trial = { source: 'signup', endMs: trialEnd };
        if (params[0] === fresh) state.pending = true;
        return row('result', JSON.stringify(state), 3802);
      }
      return empty;
    });
    const check = async (id, plan, status = 200) => {
      const sid = randomUUID();
      sessions.set(sid, id);
      const token = await issueDesktopToken(id, key, sid);
      const started = Date.now();
      const response = await send('http://127.0.0.1:' + server.address().port + url.pathname, {
        headers: { Authorization: 'Bearer ' + token },
      });
      assert.equal(response.status, status);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      const body = await response.json();
      if (status === 200) {
        assert.equal(body.account.id, id);
        assert.equal(body.account.plan, plan);
        assert.equal(body.account.trialSource, plan === 'pro_trial' ? 'signup' : undefined);
        if (plan === 'pro') {
          assert.deepEqual(body.account.billingSummary, {
            interval: 'month',
            accessEndsAt: end * 1000,
            autoRenew: failure !== 'cancel',
            ...(failure !== 'cancel' && { nextRenewalAt: end * 1000 }),
            ...(!failure && { nextChargeAt: (end + 60) * 1000, nextChargeBrlCents: 3900 }),
          });
        } else if (plan === 'pro_trial') {
          assert.deepEqual(body.account.billingSummary, { accessEndsAt: trialEnd });
          assert.ok(body.account.trialRemainingMs >= trialEnd - Date.now());
          assert.ok(body.account.trialRemainingMs <= trialEnd - started);
          assert.deepEqual(body.account.planRules, (await import('../src/lib/plan-rules.ts')).planRules.pro);
        }
        if (!plan || plan === 'free') assert.equal(body.account.billingSummary, undefined);
        assert.equal(!!body.account.planRules, !!plan);
      } else assert.equal(body.error.code, status === 401 ? 'authentication_required' : 'auth_unavailable');
      assert.ok(!JSON.stringify(logs.mock.calls.map((c) => c.arguments)).includes(token));
    };
    await check(free, 'free');
    await check(paid, 'pro');
    await check(trial, 'pro_trial');
    await check(legacyTrial, 'pro_trial');
    await check(fresh, 'free');
    failure = 'activation';
    await check(fresh, 'free');
    for (failure of ['stripe', 'checkout']) {
      await check(paid, undefined);
      await check(free, 'free');
    }
    for (failure of ['other', 'preview', 'unknown', 'cancel']) await check(paid, 'pro');
    failure = 'revoked';
    await check(paid, undefined, 401);
    failure = 'db';
    await check(free, undefined, 503);
    failure = null;
    await check(paid, 'pro');
    const output = JSON.stringify(logs.mock.calls.map((c) => c.arguments));
    assert.match(output, /42501/);
    assert.match(output, /signupTrial/);
    assert.match(output, /billing.status/);
    assert.ok(!output.includes('@') && !output.includes(paid) && !output.includes(free));
  },
);
