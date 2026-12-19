import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { promotionLink, promotionParam } from '../src/lib/promotion-code.ts';
import { referralParam } from '../src/lib/referral-link.ts';

const origin = 'https://streamerspace.com.br';

test('links de cupom começam na home e funcionam junto com indicações em outras páginas', () => {
  assert.equal(promotionLink(origin, 'EUCAVALO'), origin + '/?cupom=EUCAVALO');
  for (const path of ['/', '/blog/', '/conta/faturamento/']) {
    const page = new URL(path + '?ref=05ab16933bc3&cupom=eucavalo&utm_source=live', origin);
    assert.equal(promotionParam(page), 'EUCAVALO');
    assert.equal(referralParam(page), '05AB16933BC3');
  }
  for (const query of ['', '?cupom=', '?cupom=EU%2FCAVALO', '?cupom=EUCAVALO&cupom=OUTRO']) {
    assert.equal(promotionParam(new URL(query, origin)), undefined);
  }
});

test('a função do Netlify guarda o cupom para o faturamento', { skip: process.env.TEST_DEVICE_BUILD !== 'yes' }, async () => {
  const { default: handler } = await import('../.netlify/v1/functions/ssr/ssr.mjs');
  const send = (path, headers) => handler(new Request(origin + path, { headers }), { ip: '192.0.2.25' });
  const capture = '/api/account/capture-coupon?cupom=eucavalo';
  assert.equal((await send(capture)).status, 403);
  const faq = await readFile(new URL('../dist/faq/index.html', import.meta.url), 'utf8');
  const scripts = [...faq.matchAll(/<script type="module">(.*?)<\/script>/gs)];
  const captureScript = scripts.find(([, source]) => source.includes('/api/account/capture-coupon'))?.[1];
  assert.ok(captureScript);
  const requests = [];
  for (const path of ['/', '/faq/']) {
    runInNewContext(captureScript, {
      URL, location: { href: origin + path + '?cupom=eucavalo' },
      fetch: async (url, options) => requests.push([url.pathname + url.search, options.headers]),
    });
  }
  assert.equal(requests.length, 2);
  assert.equal(requests[0][0], '/api/account/capture-coupon?cupom=EUCAVALO');
  assert.equal(requests[1][0], requests[0][0]);
  const response = await send(...requests[1]);
  assert.equal(response.status, 204);
  const cookie = response.headers.getSetCookie().find(value => value.startsWith('ss_subscription_coupon='));
  assert.match(cookie, /^ss_subscription_coupon=EUCAVALO;/);
  assert.match(cookie, /Path=\/conta\/faturamento\//);
  assert.match(cookie, /HttpOnly/);
  const billing = await send('/conta/faturamento/', { Cookie: cookie.split(';')[0] });
  assert.equal(billing.status, 200);
  assert.match(await billing.text(), /<strong\b[^>]*>EUCAVALO<\/strong>/);
  const legacy = await send('/conta/faturamento/?cupom=EUCAVALO');
  assert.equal(legacy.status, 200);
  assert.match(await legacy.text(), /<strong\b[^>]*>EUCAVALO<\/strong>/);
});
