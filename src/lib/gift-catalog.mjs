export const giftMarkets = { en: 'US', 'pt-BR': 'BR', pt: 'US', es: 'ES' };

export function resolveGiftLocale(value) {
  if (!value) return 'en';

  try {
    const locale = new Intl.Locale(value);
    if (Object.hasOwn(giftMarkets, locale.baseName)) return locale.baseName;
    if (Object.hasOwn(giftMarkets, locale.language)) return locale.language;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }

  return 'en';
}

export function giftImageUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || value !== value.trim()) return null;

  const url = URL.parse(value);
  if (url?.protocol === 'https:' && /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.tiktokcdn\.com$/.test(url.hostname) &&
      !url.username && !url.password && !url.port) return url;

  return null;
}

export function parseGiftCatalog(json, locale) {
  if (Buffer.byteLength(json) > 8 * 1024 * 1024) throw new Error(`${locale}: catálogo acima de 8 MiB`);

  const gifts = JSON.parse(json);
  if (!Array.isArray(gifts) || gifts.length === 0 || gifts.length > 20_000) {
    throw new Error(`${locale}: quantidade de presentes inválida`);
  }

  const ids = new Set();
  for (const gift of gifts) {
    if (!gift || typeof gift !== 'object' || Object.keys(gift).length !== 11 ||
        typeof gift.giftId !== 'string' || !/^[0-9]{1,24}$/.test(gift.giftId) ||
        gift.language !== locale || typeof gift.name !== 'string' || !gift.name.trim() || gift.name.length > 160 ||
        typeof gift.description !== 'string' || !Number.isSafeInteger(gift.diamondCount) || gift.diamondCount < 0 ||
        !Number.isSafeInteger(gift.type) || !giftImageUrl(gift.imageUrl) ||
        (gift.giftSubtype !== null && typeof gift.giftSubtype !== 'string') ||
        (gift.region !== null && gift.region !== giftMarkets[locale]) ||
        typeof gift.source !== 'string' || typeof gift.ownCommunityGift !== 'boolean') {
      throw new Error(`${locale}: presente inválido (${gift?.giftId ?? 'sem ID'})`);
    }
    if (ids.has(gift.giftId)) throw new Error(`${locale}: ID duplicado (${gift.giftId})`);
    ids.add(gift.giftId);
  }

  return gifts;
}
