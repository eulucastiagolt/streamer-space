import { readFile } from 'node:fs/promises';
import { giftMarkets, parseGiftCatalog } from '../src/lib/gift-catalog.mjs';

for (const locale of Object.keys(giftMarkets)) {
  const path = new URL(`../data/gifts/${locale}.json`, import.meta.url);
  const gifts = parseGiftCatalog(await readFile(path, 'utf8'), locale);
  console.log(`Catálogo ${locale}: ${gifts.length} presentes`);
}
