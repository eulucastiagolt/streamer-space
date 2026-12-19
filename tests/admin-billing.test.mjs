import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminBilling, reconcile } from '../src/lib/admin-billing.ts';
import { billingReference } from '../src/lib/billing.ts';

const accounts = [{ id: 'abc', display_name: 'Ana' }];
const session = {
  id: 'cs_test_order', client_reference_id: billingReference('abc'), amount_total: 2990,
  status: 'open', payment_status: 'unpaid', created: 1780000000, expires_at: 1780086400,
};

test('preserva checkout sem atribuí-lo a uma conta diferente', () => {
  const [row] = reconcile(accounts, [{ session: { ...session, client_reference_id: billingReference('other') }, plan: 'monthly' }]);
  assert.equal(row.account, undefined);
  assert.equal(row.name, 'Conta não vinculada');
  assert.equal(row.state, 'Pendente');
  assert.equal(row.label, 'Expiração');
});

test('distingue pagamentos, checkouts expirados e assinaturas em atraso', () => {
  const subscription = { id: 'sub_mine', amount: 2990, status: 'past_due', currentPeriodEnd: '2026-12-31T00:00:00Z' };
  const rows = reconcile(accounts, [
    { session: { ...session, status: 'complete', payment_status: 'paid' }, plan: 'monthly', subscription },
    { session: { ...session, status: 'expired' }, plan: 'monthly' },
  ]);
  assert.deepEqual(rows.map(r => [r.name, r.state]), [['Ana', 'Pago'], ['Ana', 'Em atraso'], ['Ana', 'Expirado']]);
  assert.equal(rows[1].amount, 2990);
});

test('bloqueia consulta sem administrador e fora do ambiente local', async () => {
  await assert.rejects(adminBilling({ id: '' }, new URL('http://localhost'), true, []), /restrito/);
  await assert.rejects(adminBilling({ id: 'a'.repeat(64), emailVerified:false }, new URL('https://example.org'), false, []));
});
