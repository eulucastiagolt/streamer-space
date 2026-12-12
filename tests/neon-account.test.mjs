import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountId } from '../src/lib/streamer-account.ts';

test('preserva vínculos explícitos e rejeita destinos ambíguos', () => {
  const old = accountId('https://old.test', 'old', {});
  const id = accountId('https://neon.test', 'one', {});
  const other = accountId('https://neon.test', 'two', {});
  const env = aliases => ({ STREAMER_ACCOUNT_ALIASES: JSON.stringify(aliases) });
  assert.equal(accountId('https://neon.test', 'one', env({ [id]: old })), old);
  assert.equal(accountId('https://neon.test', 'two', env({ [id]: old })), other);
  assert.throws(() => accountId('https://neon.test', 'one', env({ [id]: old, [other]: old })));
  assert.throws(() => accountId('https://neon.test', 'one', env({ [id]: other, [other]: old })));
});
