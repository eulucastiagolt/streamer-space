import assert from 'node:assert/strict';
import { test } from 'node:test';
import { billing, localBilling } from '../src/lib/test-billing.ts';

const origin = 'http://localhost:4321';
const env = { STREAMER_BILLING_SANDBOX: 'true', ABACATE_PAY_API_KEY: 'abc_dev_fake', ABACATE_MONTHLY_ID: 'prod_m', ABACATE_ANNUAL_ID: 'prod_a' };
const json = data => Response.json({ data });

test('requer ativação explícita e bloqueia produção, acesso remoto e chaves reais', () => {
  const disabled = { ...env, STREAMER_BILLING_SANDBOX: undefined };
  assert.equal(localBilling(new URL(origin), true, env), true);
  assert.equal(localBilling(new URL(origin), true, disabled), false);
  assert.equal(localBilling(new URL(origin), false, env), false);
  assert.equal(localBilling(new URL('https://localhost.example'), true, env), false);
  assert.throws(() => billing(origin, 'user', disabled));
  assert.throws(() => billing(origin, 'user', { ...env, ABACATE_PAY_API_KEY: 'abc_prod_fake' }));
  assert.throws(() => billing('https://example.org', 'user', env));
});

test('reutiliza o checkout e só confirma uma assinatura ativa da mesma conta', async t => {
  const rows = [];
  let subscriptions = [];
  let cancellations = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/checkouts/list')) {
      const externalId = new URL(url).searchParams.get('externalId');
      return json(rows.filter(row => row.externalId === externalId));
    }
    if (path.endsWith('/subscriptions/list')) return json(subscriptions);
    if (path.endsWith('/subscriptions/cancel')) {
      cancellations++;
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body), { id: 'subs_1' });
      subscriptions[0].status = 'CANCELLED';
      return json(subscriptions[0]);
    }
    assert.equal(path, '/v2/subscriptions/create');
    const body = JSON.parse(options.body);
    assert.deepEqual(body.items, [{ id: 'prod_a', quantity: 1 }]);
    assert.deepEqual(body.card, { maxInstallments: 12, passFeesToCustomer: false });
    const existing = rows.find(row => row.externalId === body.externalId);
    if (existing) return json(existing);
    const row = { ...body, id: 'bill_' + (rows.length + 1), devMode: true, amount: 29900,
      status: 'PENDING', url: 'https://app.abacatepay.com/test-' + (rows.length + 1) };
    rows.push(row);
    return json(row);
  });
  const client = billing(origin, 'user', env);
  await Promise.all([client.checkout('annual'), client.checkout('annual')]);
  assert.equal(await client.checkout('annual'), rows[0].url);
  assert.equal(rows.length, 1);
  assert.equal((await client.status()).active, undefined);
  rows[0].status = 'PAID';
  subscriptions = [{ status: 'ACTIVE', checkoutId: 'bill_other' }];
  await assert.rejects(client.status());
  subscriptions = [{ id: 'subs_1', devMode: true, status: 'ACTIVE', checkoutId: 'bill_1' }];
  subscriptions[0].currentPeriodEnd = '2027-12-01T12:00:00Z';
  const status = await client.status();
  assert.equal(status.active, 'annual');
  assert.equal(status.plans.find(p => p.paid).active.currentPeriodEnd, subscriptions[0].currentPeriodEnd);
  assert.equal((await billing(origin, 'other', env).status()).active, undefined);
  assert.equal(await client.checkout('monthly'), origin + '/conta/faturamento/');
  await assert.rejects(billing(origin, 'other', env).cancel('annual', 'subs_1'));
  await assert.rejects(client.cancel('annual', 'subs_old'));
  await assert.rejects(client.cancel('monthly', 'subs_1'));
  subscriptions[0].devMode = false;
  await assert.rejects(client.status());
  await assert.rejects(client.cancel('annual', 'subs_1'));
  assert.equal(cancellations, 0);
  subscriptions[0].devMode = true;
  await client.cancel('annual', 'subs_1');
  await assert.rejects(client.cancel('annual', 'subs_1'));
  assert.equal(cancellations, 1);
  assert.equal((await client.status()).plans.find(p => p.paid).plan, "annual");
  assert.equal((await client.status()).active, undefined);
  const next = await client.checkout('annual');
  assert.equal(next, rows[1].url);
  assert.notEqual(rows[0].externalId, rows[1].externalId);
  assert.equal(await client.checkout('annual'), next);
});

test('recusa checkout fora do ambiente de teste ou em domínio externo', async t => {
  const row = { id: 'bill_2', devMode: false, amount: 2990, status: 'PENDING', url: 'https://app.abacatepay.com/test' };
  t.mock.method(globalThis, 'fetch', async (_, options) =>
    options.body ? json({ ...JSON.parse(options.body), ...row }) : json([]));
  const client = billing(origin, 'user', env);
  await assert.rejects(client.checkout('monthly'));
  row.devMode = true;
  row.url = 'https://example.org/test';
  await assert.rejects(client.checkout('monthly'));
});
