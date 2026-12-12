import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { signingKey, issueDesktopToken } from '../src/lib/desktop-jwt.ts';

// Run after npm run build with TEST_DEVICE_BUILD=yes. No database or OAuth access.
test('build de produção recusa ativação e JWT local mesmo em loopback',
  { skip: process.env.TEST_DEVICE_BUILD !== 'yes' }, async t => {
    process.env.ASTRO_NODE_AUTOSTART = 'disabled';
    process.env.STREAMER_DEVICE_JWT_SECRET = randomBytes(32).toString('hex');
    const { handler } = await import('../dist/server/entry.mjs');
    const server = createServer(handler);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const origin = 'http://127.0.0.1:' + server.address().port;
    const token = await issueDesktopToken('c'.repeat(64), signingKey());
    for (const [path, method, status] of [
      ['/conta/desktop/', 'GET', 404],
      ['/api/v1/account/device/start', 'POST', 404],
      ['/api/v1/account/device/token', 'POST', 404],
      ['/api/v1/account/me', 'GET', 401],
    ]) {
      const response = await fetch(origin + path, {
        method, redirect: 'manual', headers: { Authorization: 'Bearer ' + token },
      });
      assert.equal(response.status, status, path);
      assert.match(response.headers.get('cache-control'), /no-store/);
    }
  });
