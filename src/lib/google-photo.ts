export function googlePhoto(value: unknown) {
  if (typeof value !== 'string' || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === 'https:' && /^lh[0-9]+\.googleusercontent\.com$/.test(url.hostname) &&
      !url.port && !url.username && !url.password) return url.href;
}
