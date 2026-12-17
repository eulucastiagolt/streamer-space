export function loginReturn(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048 || !/^\/(?:admin|conta|privacidade|agencia|convite)\//.test(value) ||
      /[\\#\u0000-\u0020\u007f]/.test(value)) return;
  const url = new URL(value, 'https://local.invalid');
  if (url.origin !== 'https://local.invalid' || url.pathname.startsWith('/conta/confirmar') ||
      url.pathname.startsWith('/admin/confirmar') || !/^\/(?:admin|conta|privacidade|agencia|convite)\//.test(url.pathname)) return;
  return url.pathname + url.search;
}

export function confirmationPath(path: string, newTab = false) {
  const params = new URLSearchParams({ voltar: path });
  if (newTab) params.set('aba', '1');
  return '/conta/confirmar/?' + params;
}
