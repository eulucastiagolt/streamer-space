export const validCode = (value: string) => /^[A-F0-9]{12}$/.test(value);

export function referralLink(origin: string, code: string) {
  const link = new URL('/', origin);
  link.searchParams.set('ref', code);
  return link.href;
}

export function referralParam(url: URL) {
  const values = url.searchParams.getAll('ref');
  const code = values[0]?.toUpperCase();
  return values.length === 1 && validCode(code) ? code : null;
}
