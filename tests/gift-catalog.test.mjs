import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { giftMarkets, parseGiftCatalog, resolveGiftLocale } from '../src/lib/gift-catalog.mjs';
import { renewGiftImage } from '../scripts/refresh-gift-images.mjs';

const catalogs = Object.fromEntries(await Promise.all(Object.keys(giftMarkets).map(async locale => {
  const json = await readFile(new URL(`../data/gifts/${locale}.json`, import.meta.url), 'utf8');
  return [locale, parseGiftCatalog(json, locale)];
})));

test('resolve variantes BCP 47 e usa o idioma base antes do inglês', () => {
  for (const [input, locale] of [
    [null, 'en'], ['en-US', 'en'], ['pt-BR', 'pt-BR'], ['pt', 'pt'], ['es-ES', 'es'],
    ['zz-ZZ', 'en'], ['pt-br-u-nu-latn', 'pt-BR'], ['pt-PT', 'pt'], ['pt_BR', 'en'], ['es-MX', 'es'],
  ]) assert.equal(resolveGiftLocale(input), locale);
});

test('mantém traduções independentes e rejeita ID duplicado e URLs fora do CDN', () => {
  const giftId = '1564231';
  const brazilian = catalogs['pt-BR'].find(gift => gift.giftId === giftId);
  const portuguese = catalogs.pt.find(gift => gift.giftId === giftId);
  const english = catalogs.en.find(gift => gift.giftId === giftId);
  assert.equal(new Set([brazilian.name, portuguese.name, english.name]).size, 3);
  assert.ok(catalogs.en.some(gift => gift.giftSubtype === 'community_gift'));
  assert.throws(() => parseGiftCatalog(JSON.stringify([brazilian, brazilian]), 'pt-BR'), /ID duplicado/);

  for (const imageUrl of [
    'https://tiktokcdn.com/image.webp', 'http://p16.tiktokcdn.com/image.webp',
    'https://p16.tiktokcdn.com.evil.example/image.webp', 'https://evil.example/image.webp',
    'https://user:password@p16.tiktokcdn.com/image.webp', 'https://p16.tiktokcdn.com:8443/image.webp',
  ]) {
    assert.throws(() => parseGiftCatalog(JSON.stringify([{ ...brazilian, imageUrl }]), 'pt-BR'), /presente inválido/);
  }
});

test('renova link expirado com WebP do CDN e rejeita redirecionamento, conteúdo incorreto e imagem acima do limite', async () => {
  const base = 'https://p16.tiktokcdn.com/';
  const outside = 'https://evil.example/valid';
  const valid = base + 'valid';
  const webp = Buffer.from('524946460400000057454250', 'hex');
  const headers = { 'Content-Type': 'image/webp' };
  const seen = [];
  const request = async (url, options) => {
    assert.equal(options.redirect, 'manual');
    seen.push(url.href);
    switch (url.pathname) {
      case '/expired': return new Response(null, { status: 404 });
      case '/redirect': return new Response(null, { status: 302, headers: { Location: valid } });
      case '/bad': return new Response('imagem inválida', { headers });
      case '/oversized': return new Response(Buffer.alloc(2 * 1024 * 1024 + 1), { headers });
      case '/valid': return new Response(webp, { headers });
      default: throw new Error('URL inesperada');
    }
  };
  const candidates = [base + 'redirect', outside, base + 'bad', base + 'oversized'];
  assert.equal(await renewGiftImage(base + 'expired', candidates, request), null);
  assert.equal(await renewGiftImage(base + 'expired', [...candidates, valid], request), valid);
  assert.ok(!seen.includes(outside));
  assert.equal(await renewGiftImage(valid, [base + 'expired'], request), valid);
});

const origin = process.env.GIFT_API_ORIGIN;
const testNetlifyBuild = process.env.TEST_GIFT_BUILD === 'yes';
test('rota pública retorna o catálogo completo ao alternar idiomas', { skip: !origin && !testNetlifyBuild }, async () => {
  let request = fetch;
  if (!origin) {
    const { createHandler } = await import('../.netlify/build/entry.mjs');
    const handler = createHandler({});
    request = url => handler(new Request(url), { ip: '127.0.0.1' });
  }

  for (const [query, locale] of [
    ['', 'en'], ['?locale=pt-BR', 'pt-BR'], ['?locale=en-US', 'en'], ['?locale=pt', 'pt'],
    ['?locale=es-ES', 'es'], ['?locale=zz-ZZ', 'en'], ['?locale=pt-BR', 'pt-BR'],
  ]) {
    const start = performance.now();
    const response = await request(new URL('/v1/gift' + query, origin || 'https://streamerspace.com.br'), {
      redirect: 'manual', signal: AbortSignal.timeout(4000),
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/json(?:;|$)/);
    assert.equal(response.headers.get('content-language'), locale);
    if (!origin) assert.equal(response.headers.get('netlify-vary'), 'query=locale');
    const body = await response.text();
    assert.ok(performance.now() - start < 4000, `Resposta demorou quatro segundos (${query})`);
    assert.deepEqual(parseGiftCatalog(body, locale), catalogs[locale]);
  }
});
