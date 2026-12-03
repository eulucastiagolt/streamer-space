import type { APIRoute } from 'astro';
import { WEBHOOK_DISCORD } from 'astro:env/server';
import { z } from 'astro/zod';
import { feedbackCategories, feedbackCategoryIds } from '../../lib/feedback';

export const prerender = false;

const feedbackSchema = z.object({
  category: z.enum(feedbackCategoryIds),
  subject: z.string().trim().max(100).optional(),
  message: z.string().trim().min(10).max(1000),
  version: z.string().trim().max(40).optional(),
  system: z.string().trim().max(80).optional(),
  steps: z.string().trim().max(600).optional(),
  expected: z.string().trim().max(400).optional(),
  website: z.string().max(200).optional(),
});

const maxBodyBytes = 8192;
const windowMs = 60_000;
const limits = new Map<string, { count: number; expiresAt: number }>();
let nextCleanup = 0;

function canSubmit(address: string) {
  const now = Date.now();
  if (now >= nextCleanup) {
    for (const [key, limit] of limits) {
      if (limit.expiresAt <= now) limits.delete(key);
    }
    nextCleanup = now + windowMs;
  }

  const current = limits.get(address);
  if (!current || current.expiresAt <= now) {
    limits.set(address, { count: 1, expiresAt: now + windowMs });
    return true;
  }

  if (current.count >= 5) return false;
  current.count += 1;
  return true;
}

async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > maxBodyBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';

  const decoder = new TextDecoder();
  let size = 0;
  let text = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > maxBodyBytes) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function error(message: string, status: number) {
  return Response.json({ message }, { status });
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const site = request.headers.get('sec-fetch-site');
  if (site === 'cross-site' || site === 'same-site') return error('Origem inválida.', 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return error('Formato de envio inválido.', 415);
  }
  if (!canSubmit(clientAddress)) return error('Muitos envios em pouco tempo. Aguarde um minuto e tente novamente.', 429);

  let input: unknown;
  try {
    const text = await readBody(request);
    if (text === null) return error('O feedback excede o tamanho permitido.', 413);
    input = JSON.parse(text);
  } catch {
    return error('Formato de envio inválido.', 400);
  }

  const result = feedbackSchema.safeParse(input);
  if (!result.success) return error('Confira o assunto e a mensagem do feedback.', 400);

  const { category, subject, message, version, system, steps, expected, website } = result.data;
  if (website) return Response.json({ ok: true });
  const messageSubject = category === 'other' ? subject : feedbackCategories[category].label;
  if (!messageSubject || messageSubject.length < 3) return error('Digite pelo menos 3 caracteres no assunto.', 400);

  if (!WEBHOOK_DISCORD) return error('O envio de feedback está temporariamente indisponível.', 503);

  const fields: { name: string; value: string; inline?: boolean }[] = [
    { name: 'Assunto', value: messageSubject },
    { name: 'Mensagem', value: message },
  ];
  if (version) fields.push({ name: 'Versão do app', value: version, inline: true });
  if (system) fields.push({ name: 'Sistema', value: system, inline: true });
  if (category === 'bug' && steps) fields.push({ name: 'Passos para reproduzir', value: steps });
  if (category === 'bug' && expected) fields.push({ name: 'Resultado esperado', value: expected });

  const response = await fetch(WEBHOOK_DISCORD, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      allowed_mentions: { parse: [] },
      embeds: [{ title: 'Feedback · Streamer Space', color: 0xff843c, fields }],
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  }).catch(() => undefined);
  if (!response?.ok) return error('Não foi possível enviar o feedback. Tente novamente em instantes.', 502);

  return Response.json({ ok: true });
};
