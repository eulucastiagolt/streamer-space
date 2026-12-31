import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { desktopPlan, desktopBillingSummary } from '../src/lib/pro-trials.ts';
import { accountId } from '../src/lib/streamer-account.ts';
import { campaignPeriod } from '../src/lib/trial-orders.ts';

test('Saldo, expiração, oferta e precedência da assinatura', () => {
  const trial = { trial: { source: 'campaign', endMs: 2000 } };
  const paid = {
    plans: [{ active: { currentPeriodEnd: new Date(5000).toISOString(), cancelsAtPeriodEnd: true } }],
  };
  assert.deepEqual(desktopPlan(false, trial, undefined, 1999), { plan: 'pro_trial', trialRemainingMs: 1 });
  assert.deepEqual(desktopPlan(false, trial, undefined, 2000), { plan: 'free' });
  assert.deepEqual(desktopPlan(false, trial, paid, 1000), { plan: 'pro', proRemainingMs: 4000 });
  assert.deepEqual(desktopPlan(false, trial, paid, 5000), { plan: 'free' });
  const offer = { id: 'x', days: 3, endMs: 1000 };
  assert.deepEqual(desktopPlan(false, { offer }, { plans: [] }, 999), {
    plan: 'free',
    proSubscriptionCampaign: { id: 'x', days: 3, remainingMs: 1 },
  });
  assert.deepEqual(desktopPlan(false, { offer }, { plans: [] }, 1000), { plan: 'free' });
  assert.deepEqual(desktopPlan(false, { offer }, { plans: [{ active: {} }] }, 999), { plan: 'pro' });
});

test('Só o ciclo pago confirmado estende o acesso, inclusive após cancelar', () => {
  const order = {
    id: 'x',
    source: 'a',
    live: false,
    customer_id: 'cus_x',
    price_id: 'price_x',
    amount_cents: 4990,
    days: 1,
    started_at: new Date(100000).toISOString(),
  };
  const sub = {
    id: 'sub_x',
    livemode: false,
    status: 'trialing',
    metadata: { ss_order: 'x', ss_campaign: 'a' },
    customer: 'cus_x',
    latest_invoice: { customer: 'cus_x', amount_paid: 0 },
    trial_start: 100,
    trial_end: 86500,
    cancel_at_period_end: true,
    items: {
      has_more: false,
      data: [
        {
          quantity: 1,
          current_period_start: 86500,
          current_period_end: 90000,
          price: { id: 'price_x', unit_amount: 4990, currency: 'brl' },
        },
      ],
    },
  };
  assert.equal(campaignPeriod(order, sub).paid, false);
  assert.throws(() => campaignPeriod(order, { ...sub, customer: 'cus_y' }));
  assert.throws(() => campaignPeriod(order, { ...sub, trial_end: 86501 }));
  sub.status = 'active';
  sub.latest_invoice = {
    amount_paid: 4990,
    status: 'paid',
    currency: 'brl',
    customer: 'cus_x',
    lines: { data: [{ amount: 4990, period: { start: 86500, end: 90000 } }] },
  };
  const paid = campaignPeriod(order, sub);
  assert.equal(paid.paid, true);
  assert.equal(paid.cancelsAtPeriodEnd, true);
  assert.equal(Date.parse(paid.currentPeriodEnd), 90000000);
  sub.latest_invoice.status = 'open';
  assert.equal(campaignPeriod(order, sub).paid, false);
  sub.status = 'past_due';
  assert.equal(campaignPeriod(order, sub).paid, false);
});

test(
  'Migração, identidade, concorrência e janelas no PostgreSQL',
  { skip: !process.env.PGLITE_MODULE },
  async (t) => {
    const { PGlite } = await import(process.env.PGLITE_MODULE);
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(
      'create role streamer_accounts_runtime; create schema neon_auth;create table neon_auth."user"(id uuid primary key,"createdAt" timestamptz,"emailVerified" boolean,email text); create table neon_auth.account("userId" uuid,"providerId" text,"accountId" text);',
    );
    for (const n of ['001', '003', '005', '012', '013', '024', '038', '038']) {
      const file = readdirSync('db/migrations').find((f) => f.startsWith(n));
      await db.exec(readFileSync('db/migrations/' + file, 'utf8'));
    }
    const issuer = 'https://issuer.test';
    const create = async (verified = true, google = randomUUID()) => {
      const uid = randomUUID(),
        id = accountId(issuer, uid);
      await db.query('insert into neon_auth."user" values($1,clock_timestamp(),$2,$3)', [
        uid,
        verified,
        'a@test.com',
      ]);
      await db.query('insert into neon_auth.account values($1,$2,$3)', [uid, 'google', google]);
      return { id, uid, google };
    };
    const state = async ({ id }, mode = 'read', paid = false, campaign = null, sid = null) =>
      (
        await db.query('select ss_trial_state($1,$2,$1,$3,$4,$5,$6) result', [
          id,
          issuer,
          mode,
          paid,
          campaign,
          sid,
        ])
      ).rows[0].result;
    const old = await create(),
      paid = await create(),
      blocked = await create();
    assert.equal((await state(old, 'desktop')).trial, undefined);
    await db.query('select ss_activate_trials($1,$2)', [[old.id, paid.id, blocked.id], [paid.id]]);
    await db.query('select ss_activate_trials($1,$2)', [[paid.id], []]);
    assert.equal((await state(paid, 'desktop')).trial, undefined);
    assert.equal((await state(old, 'web')).trial, undefined);
    assert.equal((await state(old, 'desktop', false, null, randomUUID())).status, 401);
    assert.equal((await state(blocked, 'desktop', true)).trial, undefined);
    assert.equal((await state(blocked, 'desktop')).trial, undefined);
    const [a, b] = await Promise.all([state(old, 'desktop'), state(old, 'desktop')]);
    assert.equal(a.trial.endMs, b.trial.endMs);
    assert.ok(Math.abs(a.trial.endMs - Date.now() - 259200000) < 5000);
    const person = await create(false);
    assert.equal((await state(person, 'web')).trial, undefined);
    await db.query('update neon_auth."user" set "emailVerified"=true where id=$1', [person.uid]);
    const signup = await state(person, 'web');
    assert.equal(signup.trial.source, 'signup');
    for (const result of [a, signup]) assert.equal(desktopPlan(false, result).trialSource, 'signup');
    assert.equal(
      (await db.query(
        `select count(*)::int as grants from ss_pro_trials
         where account_id in ($1, $2) and source='signup'
           and ends_at-started_at=interval '72 hours'
           and checkout_id is null and subscription_id is null`,
        [old.id, person.id],
      )).rows[0].grants,
      2,
    );
    await db.query('update neon_auth."user" set email=$1 where id=$2', ['b@test.com', person.uid]);
    assert.deepEqual((await state(person, 'web')).trial, signup.trial);
    await db.query('delete from neon_auth."user" where id=$1', [person.uid]);
    assert.equal((await state(person)).status, 401);
    const recreated = await create(true, person.google);
    assert.equal((await state(recreated, 'web')).trial, undefined);
    await db.query('insert into ss_admins(account_id) values($1)', [old.id]);
    await db.query(
      `insert into ss_pro_campaigns select i,i,7,now()-interval '2 days',now()+interval '1 day','all','published',$1 from unnest(array['beta','alpha']) i`,
      [old.id],
    );
    await assert.rejects(db.exec('update ss_pro_campaigns set days=8'));
    assert.equal((await state(old, 'subscribe', false, 'alpha')).status, 409);
    await db.query(
      "update ss_pro_trials set started_at=now()-interval '3 days',ends_at=now() where account_id=$1",
      [old.id],
    );
    assert.equal((await state(old, 'subscribe', true, 'alpha')).status, 409);
    assert.equal((await state(old)).offer.id, 'alpha');
    assert.equal((await state(old, 'preview', false, 'alpha')).offer.days, 7);
    await db.exec("update ss_pro_campaigns set ends_at=now() where id='alpha'");
    assert.equal((await state(old, 'subscribe', false, 'alpha')).status, 410);
    await db.exec('set role streamer_accounts_runtime');
    const attempts = await Promise.all([
      state(old, 'subscribe', false, 'beta'),
      state(old, 'subscribe', false, 'beta'),
    ]);
    assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await state(old)).trial, undefined);
    const order = attempts.find((r) => r.order).order;
    await db.query("update ss_pro_trials set checkout_id='cs_test_x' where id=$1", [order]);
    await db.query('select ss_release_order($1)', [order]);
    assert.equal((await state(old)).offer.id, 'beta');
    await db.exec("update ss_pro_campaigns set state='closed' where id='beta'");
    assert.equal((await state(old)).offer, undefined);
  },
);

test(
  'Checkout de campanha, reconciliação após perda de conexão e cancelamento',
  { skip: !process.env.PGLITE_MODULE },
  async (t) => {
    const { PGlite } = await import(process.env.PGLITE_MODULE);
    const { Client } = await import('@neondatabase/serverless');
    const { campaignCheckout } = await import('../src/lib/campaign-checkout.ts');
    const { billing, billingReference } = await import('../src/lib/billing.ts');
    const { trialState } = await import('../src/lib/pro-trials.ts');
    const issuer = 'https://issuer.test',
      uid = randomUUID(),
      id = accountId(issuer, uid);
    const url = new URL('https://streamerspace.com.br');
    const sid = randomUUID();
    const key = Buffer.alloc(32, 4);
    const env = {
      STREAMER_DEVICE_JWT_SECRET: key.toString('hex'),
      STREAMER_AUTH_ISSUER: issuer,
      STREAMER_ACCOUNTS_DATABASE_URL: 'postgres://test:test@mock.example.test/test',
      STREAMER_TRIAL_SUBSCRIPTIONS: 'true',
      STREAMER_BILLING_LIVE: 'true',
      STRIPE_LIVE_TRIAL_WEBHOOK_SECRET: 'mock',
      STRIPE_LIVE_SECRET_KEY: 'sk_live_mock',
      STRIPE_LIVE_MONTHLY_PRICE_ID: 'price_x',
      STRIPE_LIVE_ANNUAL_PRICE_ID: 'price_y',
    };
    for (const [k, v] of Object.entries(env)) {
      const old = process.env[k];
      process.env[k] = v;
      t.after(() => {
        if (old === undefined) delete process.env[k];
        else process.env[k] = old;
      });
    }
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(
      'create role streamer_accounts_runtime; create schema neon_auth;create table neon_auth."user"(id uuid primary key,"createdAt" timestamptz,"emailVerified" boolean,email text); create table neon_auth.account("userId" uuid,"providerId" text,"accountId" text);',
    );
    for (const n of ['001', '003', '005', '009', '010', '012', '013', '017', '024', '028', '038']) {
      const file = readdirSync('db/migrations').find((f) => f.startsWith(n));
      await db.exec(readFileSync('db/migrations/' + file, 'utf8'));
    }
    await db.exec(`insert into neon_auth."user" values('${uid}',now(),true,'x@test.com');
    insert into neon_auth.account values('${uid}','google','abc');
    insert into ss_admins(account_id) values('${id}');
    insert into streamer_accounts(id) values('${id}');
    insert into ss_device_sessions(id,account_id,refresh_hash) values('${sid}','${id}',repeat('a',64));
    insert into ss_stripe_customers values('${id}','cus_x');
    insert into ss_pro_campaigns values('summer','Summer',7,now()-interval '1 day',now()+interval '1 day','all','published','${id}');
    select ss_activate_trials('{}','{}'); set role streamer_accounts_runtime;`);
    t.mock.method(Client.prototype, 'connect', async () => {});
    t.mock.method(Client.prototype, 'end', async () => {});
    t.mock.method(Client.prototype, 'query', async (q, p) => db.query(q, p));
    let sub,
      created = 0,
      owner = 'other',
      refused = true;
    const price = {
      id: 'price_x',
      currency: 'brl',
      active: true,
      livemode: true,
      unit_amount: 4990,
      recurring: { interval: 'month', interval_count: 1 },
    };
    t.mock.method(globalThis, 'fetch', async (input, options) => {
      const path = new URL(input).pathname;
      if (path === '/sql') {
        const { query, params } = JSON.parse(options.body);
        const r = await db.query(
          query,
          params.map((v) => (v === 'true' ? true : v === 'false' ? false : v)),
          { rowMode: 'array' },
        );
        return Response.json({
          ...r,
          rows: r.rows.map((row) =>
            row.map((v) =>
              v == null
                ? null
                : typeof v === 'boolean'
                  ? v
                    ? 't'
                    : 'f'
                  : v instanceof Date
                    ? v.toISOString().replace('T', ' ').replace('Z', '+00')
                    : typeof v === 'object'
                      ? JSON.stringify(v)
                      : String(v),
            ),
          ),
        });
      }
      const body = options.body;
      if (path === '/v1/prices/price_x') return Response.json(price);
      if (path === '/v1/checkout/sessions' && !body) return Response.json({ has_more: false, data: [] });
      if (path === '/v1/checkout/sessions') {
        assert.equal(body.get('mode'), 'setup');
        return Response.json({
          mode: 'setup',
          customer: 'cus_x',
          livemode: true,
          url: 'https://checkout.stripe.com/authorize',
        });
      }
      if (path === '/v1/checkout/sessions/cs_live_abc')
        return Response.json({
          id: 'cs_live_abc',
          mode: 'setup',
          customer: 'cus_x',
          livemode: true,
          client_reference_id: owner,
          status: 'complete',
          metadata: { campaign: 'summer', price: 'price_x' },
          setup_intent: { status: 'succeeded', customer: 'cus_x', payment_method: 'pm_abc' },
        });
      if (path === '/v1/subscriptions' && !body) return Response.json({ data: sub ? [sub] : [] });
      if (path === '/v1/subscriptions') {
        assert.equal(body.get('trial_period_days'), '7');
        assert.equal(options.headers['Idempotency-Key'], 'trial-' + body.get('metadata[ss_order]'));
        if (refused) return Response.json({}, { status: 402 });
        created++;
        const now = Math.floor(Date.now() / 1000);
        sub = {
          id: 'sub_x',
          livemode: true,
          customer: 'cus_x',
          trial_start: now,
          trial_end: now + 7 * 86400,
          status: 'trialing',
          cancel_at_period_end: false,
          metadata: { ss_order: body.get('metadata[ss_order]'), ss_campaign: 'summer' },
          items: { has_more: false, data: [{ quantity: 1, price }] },
          latest_invoice: { amount_paid: 0, customer: 'cus_x' },
        };
        throw Error('Conexão interrompida');
      }
      if (path === '/v1/subscriptions/sub_x') {
        if (body) {
          assert.equal(body.get('cancel_at_period_end'), 'true');
          sub.cancel_at_period_end = true;
        }
        return Response.json(sub);
      }
      throw Error(path);
    });
    const { createHandler } = await import('../.netlify/build/entry.mjs');
    const handler = createHandler({});
    const { issueDesktopToken } = await import('../src/lib/desktop-jwt.ts');
    const token = await issueDesktopToken(id, key, sid);
    const call = (path, options) => handler(new Request(new URL(path, url), options), { ip: '192.0.2.1' });
    const me = async () => {
      const res = await call('/api/v1/account/me', { headers: { Authorization: 'Bearer ' + token } });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'private, no-store');
      return (await res.json()).account;
    };
    const before = await me();
    assert.equal(before.plan, 'free');
    assert.equal(before.proSubscriptionCampaign.id, 'summer');
    assert.ok(!('proCampaign' in before));
    assert.equal((await call('/api/v1/account/me')).status, 401);
    assert.ok((await call('/api/v1/account/pro-campaigns/redeem', { method: 'POST' })).status >= 400);
    const confirm = () => campaignCheckout(url, id, 'summer', 'monthly', 'cs_live_abc');
    assert.equal(await campaignCheckout(url, id, 'summer', 'monthly'), 'https://checkout.stripe.com/authorize');
    assert.equal((await trialState(id)).offer.id, 'summer');
    await assert.rejects(confirm(), /Autorização/);
    owner = 'trial-' + billingReference(id);
    await db.exec('update ss_pro_campaigns set ends_at=now()');
    await assert.rejects(confirm(), /Campanha/);
    await db.exec("update ss_pro_campaigns set ends_at=now()+interval '1 day'");
    await assert.rejects(confirm(), /Stripe/);
    assert.equal((await trialState(id)).offer.id, 'summer');
    refused = false;
    await assert.rejects(confirm(), /interrompida/);
    assert.equal((await trialState(id)).trial, undefined);
    const service = billing(url, false, id);
    assert.equal((await service.status()).recurring.status, 'trialing');
    const after = await me();
    assert.equal(after.plan, 'pro_trial');
    assert.equal(after.expiresAt, before.expiresAt);
    assert.equal(after.planRules.premiumOverlays, true);
    assert.ok(after.trialRemainingMs > 0 && after.trialRemainingMs <= 7 * 86400000);
    assert.equal(after.proSubscriptionCampaign, undefined);
    const event = JSON.stringify({ livemode: true, type: 'customer.subscription.created', data: { object: sub } });
    const now = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', 'mock')
      .update(now + '.' + event)
      .digest('hex');
    const webhook = (sig) =>
      call('/api/trial-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'stripe-signature': 't=' + now + ',v1=' + sig },
        body: event,
      });
    assert.equal((await webhook('bad')).status, 400);
    const end = sub.trial_end * 1000;
    assert.equal((await trialState(id)).trial.endMs, end);
    await assert.rejects(confirm(), /existente/);
    assert.equal(created, 1);
    assert.equal(await service.cancel('monthly', 'sub_x'), true);
    assert.equal(await service.cancel('monthly', 'sub_x'), false);
    assert.equal(sub.cancel_at_period_end, true);
    const duplicates = await Promise.all([webhook(signature), webhook(signature)]);
    assert.deepEqual(
      duplicates.map((r) => r.status),
      [204, 204],
    );
    assert.equal((await service.status()).recurring.cancelsAtPeriodEnd, true);
    await db.exec("update ss_pro_campaigns set state='closed'");
    const state = await trialState(id);
    assert.equal(desktopPlan(false, state, await service.status(), end - 1).trialRemainingMs, 1);
    assert.equal(desktopPlan(false, state, await service.status(), end).plan, 'free');
    await db.exec('reset role;' + readFileSync('db/rollback/038-pro-trials.sql', 'utf8'));
    assert.equal((await trialState(id)).trial.endMs, end);
    sub.cancel_at_period_end = false;
    sub.trial_end = now - 60;
    sub.trial_start = sub.trial_end - 7 * 86400;
    await db.query(
      'update ss_pro_trials set started_at=to_timestamp($1),ends_at=to_timestamp($2) where subscription_id=$3',
      [sub.trial_start, sub.trial_end, sub.id],
    );
    await db.exec('set role streamer_accounts_runtime');
    const period = { start: sub.trial_end, end: sub.trial_end + 30 * 86400 };
    Object.assign(sub.items.data[0], { current_period_start: period.start, current_period_end: period.end });
    sub.latest_invoice = {
      customer: sub.customer,
      currency: 'brl',
      status: 'open',
      amount_paid: 0,
      lines: { data: [{ amount: 4990, period }] },
    };
    sub.status = 'past_due';
    assert.equal((await me()).plan, 'free');
    sub.status = 'active';
    sub.latest_invoice.status = 'paid';
    sub.latest_invoice.amount_paid = 4990;
    const renewed = await me();
    assert.equal(renewed.plan, 'pro');
    assert.ok(renewed.proRemainingMs > 0);
    assert.equal(renewed.trialRemainingMs, undefined);
    assert.equal(await service.cancel('monthly', sub.id), true);
    assert.equal(sub.cancel_at_period_end, true);
    const paid = await service.status();
    assert.equal(desktopPlan(false, {}, paid, period.end * 1000 - 1).proRemainingMs, 1);
    assert.equal(desktopPlan(false, {}, paid, period.end * 1000).plan, 'free');
  },
);

test('Resumo anual, campanha com e sem renovação e acesso expirado', async () => {
  const endMs = Date.now() + 3600000;
  const trial = { source: 'campaign', endMs };
  const subscription = {
    campaign: trial.source,
    status: 'trialing',
    currentPeriodEnd: new Date(endMs).toISOString(),
    cancelsAtPeriodEnd: false,
    automatic: true,
  };
  const state = { plans: [], recurring: subscription, recurringPlan: 'annual' };
  const summary = { accessEndsAt: endMs, interval: 'year', autoRenew: true, nextRenewalAt: endMs };
  assert.deepEqual(await desktopBillingSummary('pro_trial', trial, state), summary);
  subscription.cancelsAtPeriodEnd = true;
  assert.deepEqual(await desktopBillingSummary('pro_trial', trial, state), {
    accessEndsAt: endMs,
    interval: 'year',
    autoRenew: false,
  });
  assert.deepEqual(await desktopBillingSummary('pro_trial', trial), { accessEndsAt: endMs });
  subscription.status = 'active';
  subscription.cancelsAtPeriodEnd = false;
  state.plans.push({ plan: 'annual', active: subscription });
  assert.deepEqual(await desktopBillingSummary('pro', undefined, state), summary);
  subscription.currentPeriodEnd = new Date(0).toISOString();
  assert.equal(await desktopBillingSummary('pro', undefined, state), undefined);
});
