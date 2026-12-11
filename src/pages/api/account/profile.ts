import type { APIRoute } from 'astro';
import { avatarLimit, parseAvatar, readAvatar, saveAvatar, saveDisplayName } from '../../../lib/streamer-profile';
import { currentWebAccount, sameWebOrigin, sendPasswordReset } from '../../../lib/streamer-web-login';

export const prerender = false;

const headers = {
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};
const formLimit = avatarLimit + 8192;

function back(section: 'perfil' | 'seguranca', result: string) {
  return new Response(null, { status: 303, headers: { ...headers, Location: `/conta/?secao=${section}&resultado=${result}` } });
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

export const GET: APIRoute = async ({ session, url }) => {
  if (url.searchParams.get('arquivo') !== 'avatar') return new Response(null, { status: 404, headers });
  try {
    const account = await currentWebAccount(session);
    if (!account) return new Response(null, { status: 401, headers });
    const avatar = await readAvatar(account.id);
    if (!avatar) return new Response(null, { status: 404, headers });
    return new Response(avatar.bytes, { headers: { ...headers, 'Content-Type': avatar.type } });
  } catch {
    return new Response(null, { status: 503, headers });
  }
};

export const POST: APIRoute = async context => {
  if (!sameWebOrigin(context)) return new Response(null, { status: 403, headers });
  const action = context.url.searchParams.get('acao');
  const section = action === 'senha' ? 'seguranca' : 'perfil';
  try {
    const account = await currentWebAccount(context.session);
    if (!account) return new Response(null, { status: 303, headers: { ...headers, Location: '/conta/' } });
    if (action === 'senha') {
      if (account.provider !== 'auth0' || !account.email || !account.emailVerified) {
        return back(section, 'senha-indisponivel');
      }
      const status = await sendPasswordReset(context, account.email);
      return back(section, status === 200 ? 'senha-enviada' : status === 429 ? 'aguarde' : 'indisponivel');
    }
    if (action === 'remover-avatar') {
      await saveAvatar(account.id, null, account.name);
      return back(section, 'avatar-removido');
    }
    if (action !== 'nome' && action !== 'avatar') return new Response(null, { status: 400, headers });
    const form = await boundedForm(context.request).catch(() => null);
    if (action === 'nome') {
      const value = form?.get('nome');
      const name = typeof value === 'string' ? value.trim() : '';
      if (!name || Array.from(name).length > 100 || /[\p{Cc}\p{Cf}]/u.test(name)) return back(section, 'nome-invalido');
      await saveDisplayName(account.id, name);
      return back(section, 'perfil-salvo');
    }
    const file = form?.get('avatar');
    const image = file instanceof File ? await parseAvatar(file) : null;
    if (!image) return back(section, 'avatar-invalido');
    await saveAvatar(account.id, image, account.name);
    return back(section, 'avatar-salvo');
  } catch {
    return back(section, 'indisponivel');
  }
};
