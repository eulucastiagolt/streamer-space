import type { APIRoute } from 'astro';
import { saveDisplayName } from '../../../lib/streamer-profile';
import { currentWebAccount, sameWebOrigin } from '../../../lib/streamer-web-login';

export const prerender = false;

const headers = {
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};
const formLimit = 8192;

function back(section: 'perfil' | 'seguranca', result: string) {
  return new Response(null, { status: 303, headers: { ...headers, Location: `/conta/${section}/?resultado=${result}` } });
}

async function boundedForm(request: Request) {
  if (Number(request.headers.get('content-length')) > formLimit) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > formLimit) {
      await reader.cancel();
      return null;
    }
    chunks.push(Uint8Array.from(value));
  }
  return new Response(new Blob(chunks), {
    headers: { 'Content-Type': request.headers.get('content-type') ?? '' },
  }).formData();
}

export const POST: APIRoute = async context => {
  if (!sameWebOrigin(context)) return new Response(null, { status: 403, headers });
  const action = context.url.searchParams.get('acao');
  const section = 'perfil';
  try {
    const account = await currentWebAccount(context.session);
    if (!account) return new Response(null, { status: 303, headers: { ...headers, Location: '/conta/perfil/' } });
    if (action !== 'nome') return new Response(null, { status: 400, headers });
    const form = await boundedForm(context.request).catch(() => null);
    const value = form?.get('nome');
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || Array.from(name).length > 100 || /[\p{Cc}\p{Cf}]/u.test(name)) return back(section, 'nome-invalido');
    await saveDisplayName(account.id, name);
    return back(section, 'perfil-salvo');
  } catch {
    return back(section, 'indisponivel');
  }
};
