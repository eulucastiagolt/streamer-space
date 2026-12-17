import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { giftImageUrl, giftMarkets, parseGiftCatalog } from '../src/lib/gift-catalog.mjs';

const imageLimit = 2 * 1024 * 1024;
const userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36';

async function isWebP(imageUrl, request) {
  const url = giftImageUrl(imageUrl);
  if (!url) return false;

  const response = await request(url, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
  if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0] !== 'image/webp' ||
      Number(response.headers.get('content-length')) > imageLimit || !response.body) {
    await response.body?.cancel();
    return false;
  }

  let size = 0;
  let header = Buffer.alloc(0);
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > imageLimit) return false;
    if (header.length < 12) {
      header = Buffer.concat([header, chunk.subarray(0, 12 - header.length)]);
    }
  }

  return header.length === 12 && header.toString('ascii', 0, 4) === 'RIFF' &&
    header.toString('ascii', 8, 12) === 'WEBP' && header.readUInt32LE(4) + 8 === size;
}

export async function renewGiftImage(current, candidates, request = fetch) {
  for (const url of new Set([current, ...candidates])) {
    if (await isWebP(url, request).catch(() => false)) return url;
  }

  return null;
}

async function loadTikTokImages(locale, region) {
  const url = new URL('https://webcast.tiktok.com/webcast/gift/list/');
  url.search = new URLSearchParams({ aid: '1988', app_language: locale, region, sys_region: region }).toString();
  const response = await fetch(url, {
    redirect: 'error',
    headers: { Accept: 'application/json', 'Accept-Language': locale, 'User-Agent': userAgent },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`${locale}: TikTok retornou HTTP ${response.status}`);

  const data = await response.json().catch(() => null);
  if (data?.status_code !== 0 || !Array.isArray(data.data?.gifts) || data.data.gifts.length === 0) {
    throw new Error(`${locale}: catálogo do TikTok indisponível`);
  }

  const images = new Map();
  for (const { id, image, icon } of data.data.gifts) {
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const urls = [icon?.url_list, image?.url_list].filter(Array.isArray).flat();
    images.set(String(id), [...(images.get(String(id)) ?? []), ...urls]);
  }
  return images;
}

async function refreshCatalog(locale, region, giftId) {
  const path = fileURLToPath(new URL(`../data/gifts/${locale}.json`, import.meta.url));
  const original = await readFile(path, 'utf8');
  const gifts = parseGiftCatalog(original, locale);
  if (giftId && !gifts.some(gift => gift.giftId === giftId)) return null;

  const candidates = await loadTikTokImages(locale, region);
  const selected = gifts.filter(gift => giftId ? gift.giftId === giftId : candidates.has(gift.giftId));
  const unavailable = [];
  let next = 0;
  let updated = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < selected.length) {
      const gift = selected[next++];
      const imageUrl = await renewGiftImage(gift.imageUrl, candidates.get(gift.giftId) ?? []);
      if (!imageUrl) unavailable.push(gift.giftId);
      else if (imageUrl !== gift.imageUrl) {
        gift.imageUrl = imageUrl;
        updated++;
      }
    }
  }));

  if (updated) {
    const replacement = '[\n' + gifts.map(gift => '  ' + JSON.stringify(gift)).join(',\n') + '\n]\n';
    parseGiftCatalog(replacement, locale);
    const temporary = `${path}.${randomUUID()}`;
    try {
      await writeFile(temporary, replacement, { flag: 'wx' });
      if (original !== await readFile(path, 'utf8')) throw new Error(`${locale}: catálogo alterado durante a atualização`);
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  console.log(`${locale}: ${selected.length} links verificados, ${updated} atualizados`);
  if (unavailable.length) console.error(`${locale}: sem WebP válido para os IDs ${unavailable.join(', ')}`);
  return unavailable.length === 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [giftId, extra] = process.argv.slice(2);
  if (extra || (giftId && !/^[0-9]{1,24}$/.test(giftId))) {
    throw new Error('Uso: node scripts/refresh-gift-images.mjs [giftId]');
  }

  let checked = false;
  for (const [locale, region] of Object.entries(giftMarkets)) {
    const result = await refreshCatalog(locale, region, giftId);
    if (result !== null) checked = true;
    if (result === false) process.exitCode = 1;
  }
  if (!checked) throw new Error(`Presente ${giftId} não encontrado`);
}
