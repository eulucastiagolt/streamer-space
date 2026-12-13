export const siteOrigin = 'https://streamerspace.com.br';

export function desktopOrigin(url: URL, dev = import.meta.env?.DEV === true) {
  if (!dev) return url.origin === siteOrigin;
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

export function desktopNotFound() {
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}
