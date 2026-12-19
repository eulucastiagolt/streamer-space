import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { legacyPromotionCookie, promotionCookie, promotionLink, promotionParam } from '../src/lib/promotion-code.ts';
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

test('a função do Netlify guarda o cupom para o faturamento', { skip: process.env.TEST_DEVICE_BUILD !== 'yes' }, async t => {
  const { default: handler } = await import('../.netlify/v1/functions/ssr/ssr.mjs');
  const send = (path, headers) => handler(new Request(origin + path, { headers }), { ip: '192.0.2.25' });
  const capture = '/api/account/capture-coupon?cupom=eucavalo';
  assert.equal((await send(capture)).status, 403);
  const faq = await readFile(new URL('../dist/faq/index.html', import.meta.url), 'utf8');
  const scripts = await Promise.all([...faq.matchAll(/<script type="module"(?: src="([^"]+)")?>(.*?)<\/script>/gs)]
    .map(async ([, path, inline]) => {
      const file = path && new URL('../dist' + path, import.meta.url);
      return { file, source: file ? await readFile(file, 'utf8') : inline };
    }));
  const captureScript = scripts.find(({ source }) => source.includes('/api/account/capture-coupon'));
  assert.ok(captureScript);
  const requests = [];
  const fetchCapture = async (url, options) => requests.push([url.pathname + url.search, options.headers]);
  for (const path of ['/', '/faq/']) {
    const location = { href: origin + path + '?cupom=eucavalo' };
    const document = { documentElement: { hasAttribute: () => false } };
    if (captureScript.file) {
      const fetchMock = t.mock.method(globalThis, 'fetch', fetchCapture);
      Object.assign(globalThis, { location, document });
      try {
        await import(captureScript.file.href + '?page=' + encodeURIComponent(path));
      } finally {
        fetchMock.mock.restore();
        delete globalThis.location;
        delete globalThis.document;
      }
    } else {
      runInNewContext(captureScript.source, { URL, location, document, fetch: fetchCapture });
    }
  }
  assert.equal(requests.length, 2);
  assert.equal(requests[0][0], '/api/account/capture-coupon?cupom=EUCAVALO');
  assert.equal(requests[1][0], requests[0][0]);
  const response = await send(...requests[1]);
  assert.equal(response.status, 204);
  const cookie = response.headers.getSetCookie().find(value => value.startsWith(promotionCookie + '='));
  assert.equal(cookie.split(';')[0], promotionCookie + '=EUCAVALO');
  assert.match(cookie, /Path=\/;/);
  assert.match(cookie, /HttpOnly/);
  const billing = await send('/conta/faturamento/', { Cookie: cookie.split(';')[0] });
  assert.equal(billing.status, 200);
  assert.match(await billing.text(), /<strong\b[^>]*>EUCAVALO<\/strong>/);
  const legacy = await send('/conta/faturamento/?cupom=EUCAVALO');
  assert.equal(legacy.status, 200);
  assert.match(await legacy.text(), /<strong\b[^>]*>EUCAVALO<\/strong>/);
  const oldCookie = await send('/conta/faturamento/', { Cookie: legacyPromotionCookie + '=EUCAVALO' });
  assert.ok(oldCookie.headers.getSetCookie().some(value => value.startsWith(promotionCookie + '=EUCAVALO;')));
  assert.match(await oldCookie.text(), /<strong\b[^>]*>EUCAVALO<\/strong>/);
});

test('exibe os valores do cupom ativo na home, comparação e faturamento', { skip: process.env.TEST_DEVICE_BUILD !== 'yes' }, async t => {
  const billingEnv = {
    STREAMER_BILLING_LIVE: 'true',
    STREAMER_ACCOUNTS_DATABASE_URL: 'postgres://fixture:fixture@coupon-db.example/test',
    STRIPE_LIVE_SECRET_KEY: 'rk_live_fixture',
    STRIPE_LIVE_MONTHLY_PRICE_ID: 'price_monthly',
    STRIPE_LIVE_ANNUAL_PRICE_ID: 'price_annual',
  };
  for (const [key, value] of Object.entries(billingEnv)) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
  }
  let active = true;
  let duration = 'once';
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    if (url.origin !== 'https://api.stripe.com') throw Error('Serviço externo inesperado');
    if (url.pathname === '/v1/promotion_codes') {
      assert.equal(url.searchParams.get('code'), 'EUCAVALO');
      return Response.json({ has_more: false, data: active ? [{
        id: 'promo_cavalo', code: 'EUCAVALO', active: true, customer: null,
        expires_at: null, max_redemptions: null, times_redeemed: 0,
        promotion: { type: 'coupon', coupon: 'ss_cavalo' }, metadata: { ss_subscription_coupon: '1' },
      }] : [] });
    }
    assert.equal(url.pathname, '/v1/coupons/ss_cavalo');
    return Response.json({ valid: true, percent_off: 20, duration });
  });
  const { default: handler } = await import('../.netlify/v1/functions/ssr/ssr.mjs');
  const send = (path, cookie = '') => handler(new Request(origin + path, {
    headers: { Cookie: cookie },
  }), { ip: '192.0.2.25' });
  const first = await send('/?cupom=EUCAVALO');
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  const saved = first.headers.getSetCookie().find(value => value.startsWith(promotionCookie + '='));
  const cookie = saved.split(';')[0];
  for (const page of [first, await send('/planos/comparar/', cookie), await send('/conta/faturamento/', cookie)]) {
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /<del\b[^>]*>.*?49,90<\/del>/);
    assert.match(html, /<strong\b[^>]*>R\$\s*39,92<\/strong>/);
    assert.match(html, /<strong\b[^>]*>R\$\s*399,20<\/strong>/);
    assert.match(html, /Primeiro mês\. Depois,/);
    assert.match(html, /Primeiro ano\. Depois,/);
  }
  duration = 'forever';
  const recurring = await (await send('/', cookie)).text();
  assert.match(recurring, /39,92/);
  assert.doesNotMatch(recurring, /Primeiro mês\. Depois,/);
  active = false;
  const inactive = await (await send('/', cookie)).text();
  assert.doesNotMatch(inactive, /R\$\s*39,92/);
});
