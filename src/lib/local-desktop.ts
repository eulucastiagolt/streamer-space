export function localDesktop(url: URL, dev = import.meta.env?.DEV === true) {
  return dev && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

export function desktopNotFound() {
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}
