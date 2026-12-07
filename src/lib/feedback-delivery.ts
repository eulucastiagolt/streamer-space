import type { APIContext } from 'astro';
import { WEBHOOK_DISCORD } from 'astro:env/server';
import { z } from 'astro/zod';
import { feedbackBodyTooLarge, feedbackCategories, feedbackCategoryIds, feedbacklandBoardUrl, feedbacklandOrgId, maxFeedbackBodyBytes } from './feedback';

const maxScreenshotBytes = 2 * 1024 * 1024;
const maxScreenshots = 4;
const maxScreenshotsBytes = 3 * 1024 * 1024;
const maxScreenshotEncoded = Math.ceil(maxScreenshotBytes / 3) * 4;

const feedbackSchema = z.object({
  category: z.enum(feedbackCategoryIds),
  subject: z.string().trim().max(100).optional(),
  message: z.string().trim().min(10).max(1000),
  version: z.string().trim().max(40).optional(),
  system: z.string().trim().max(80).optional(),
  steps: z.string().trim().max(600).optional(),
  expected: z.string().trim().max(400).optional(),
  website: z.string().max(200).optional(),
  log: z.string().optional(),
});

export const diagnosticSchema = feedbackSchema.extend({
  category: z.literal('bug'),
  subject: z.string().trim().min(3).max(100),
  version: z.string().trim().min(1).max(40),
  system: z.string().trim().min(1).max(80),
  area: z.string().trim().min(1).max(80),
  log: z.string().max(256 * 1024)
    .refine(log => Boolean(log.trim()) && new TextEncoder().encode(log).byteLength <= 256 * 1024),
  details: z.string().trim().max(600).optional(),
  screenshot: z.string().min(1).max(maxScreenshotEncoded).nullish(),
  screenshots: z.array(z.string().min(1).max(maxScreenshotEncoded)).max(maxScreenshots).optional(),
});

export const maxDiagnosticBodyBytes = 5 * 1024 * 1024;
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

export async function readBody(request: Request, maxBytes: number): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > maxBytes) return null;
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
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export function error(message: string, status: number, headers?: HeadersInit) {
  return Response.json({ message }, { status, headers });
}

async function publishFeatureRequest(message: string) {
  const description = message
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/\r?\n/g, '<br>');

  const response = await fetch(`${feedbacklandBoardUrl}/api/feedback/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orgId: feedbacklandOrgId, description }),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  }).catch(() => undefined);
  if (!response?.ok) return false;
  const post = await response.json().catch(() => null);
  return typeof post?.id === 'string' && post.id.length > 0;
}

function screenshotFile(encoded: string, index: number) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4) return null;
  const bytes = Uint8Array.from(atob(encoded), byte => byte.charCodeAt(0));
  if (bytes.length > maxScreenshotBytes) return null;
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte);
  const jpg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    && bytes.at(-2) === 255 && bytes.at(-1) === 217;
  if (png) return new File([bytes], 'captura-' + index + '.png', { type: 'image/png' });
  if (jpg) return new File([bytes], 'captura-' + index + '.jpg', { type: 'image/jpeg' });
  return null;
}

export function feedbackRequestError(request: Request) {
  const site = request.headers.get('sec-fetch-site');
  if (site === 'cross-site' || site === 'same-site') return error('Origem inválida.', 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return error('Formato de envio inválido.', 415);
  }
}

export function diagnosticScreenshots(screenshots: string[]) {
  const files: File[] = [];
  let screenshotsBytes = 0;
  for (const [index, encoded] of screenshots.entries()) {
    const image = screenshotFile(encoded, index + 1);
    if (!image) return error('Cada captura deve ser PNG ou JPEG e ter até 2 MiB.', 400);
    screenshotsBytes += image.size;
    if (screenshotsBytes > maxScreenshotsBytes) return error('As capturas podem somar até 3 MiB.', 413);
    files.push(image);
  }
  return files;
}

export function feedbackFields(data: z.infer<typeof feedbackSchema> & { area?: string; details?: string }, subject: string) {
  const { category, message, version, system, steps, expected, area, details } = data;

  const fields: { name: string; value: string; inline?: boolean }[] = [
    { name: 'Assunto', value: subject },
    { name: 'Mensagem', value: message },
  ];
  if (version) fields.push({ name: 'Versão do app', value: version, inline: true });
  if (system) fields.push({ name: 'Sistema', value: system, inline: true });
  if (category === 'bug' && steps) fields.push({ name: 'Passos para reproduzir', value: steps });
  if (category === 'bug' && expected) fields.push({ name: 'Resultado esperado', value: expected });
  if (area) fields.push({ name: 'Área do aplicativo', value: area, inline: true });
  if (details) fields.push({ name: 'Detalhes do usuário', value: details });
  return fields;
}

export function sendDiscordFeedback(webhook: string | URL, title: string, fields: ReturnType<typeof feedbackFields>, files: File[]) {
  const payload = JSON.stringify({
    allowed_mentions: { parse: [] },
    embeds: [{ title, color: 0xff843c, fields }],
    ...(files.length ? { attachments: files.map(({ name }, id) => ({ id, filename: name })) } : {}),
  });
  const multipart = new FormData();
  if (files.length) {
    multipart.set('payload_json', payload);
    files.forEach((file, index) => multipart.set(`files[${index}]`, file));
  }

  return fetch(webhook, {
    method: 'POST',
    headers: files.length ? undefined : { 'Content-Type': 'application/json' },
    body: files.length ? multipart : payload,
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  }).catch(() => undefined);
}

export async function deliverFeedback({ request, clientAddress }: APIContext, diagnostic = false) {
  const requestError = feedbackRequestError(request);
  if (requestError) return requestError;
  if (!canSubmit(clientAddress)) return error('Muitos envios em pouco tempo. Aguarde um minuto e tente novamente.', 429);

  let input: unknown;
  try {
    const text = await readBody(request, diagnostic ? maxDiagnosticBodyBytes : maxFeedbackBodyBytes);
    if (text === null) {
      return error(diagnostic ? 'O diagnóstico excede o tamanho permitido.' : feedbackBodyTooLarge, 413);
    }
    input = JSON.parse(text);
  } catch {
    return error('Formato de envio inválido.', 400);
  }

  const diagnosticResult = diagnostic ? diagnosticSchema.safeParse(input) : undefined;
  const result = diagnosticResult ?? feedbackSchema.safeParse(input);
  if (!result.success) return error('Confira os campos e o tamanho dos anexos.', 400);

  const { category, subject, message, website, log } = result.data;
  if (website) return Response.json({ ok: true });
  const messageSubject = diagnostic || category === 'other' ? subject : feedbackCategories[category].label;
  if (!messageSubject || messageSubject.length < 3) return error('Digite pelo menos 3 caracteres no assunto.', 400);

  const report = diagnosticResult?.data;
  const images = diagnosticScreenshots(report?.screenshots ?? (report?.screenshot ? [report.screenshot] : []));
  if (images instanceof Response) return images;
  const files: File[] = [];
  if (log?.trim()) {
    files.push(new File([log], diagnostic ? 'diagnostico-streamer-space.txt' : 'streamer-space.log.txt', {
      type: 'text/plain;charset=utf-8',
    }));
  }
  files.push(...images);

  if (!WEBHOOK_DISCORD) return error('O envio de feedback está temporariamente indisponível.', 503);

  const [discordDelivered, published] = await Promise.all([
    sendDiscordFeedback(WEBHOOK_DISCORD, diagnostic ? 'Diagnóstico · Streamer Space' : 'Feedback · Streamer Space',
      feedbackFields(report ?? result.data, messageSubject), files).then(response => response?.ok),
    category === 'feature' ? publishFeatureRequest(message) : undefined,
  ]);

  if (!discordDelivered && !published) {
    return error('Não foi possível enviar o feedback. Tente novamente em instantes.', 502);
  }
  if (category === 'feature') {
    const message = discordDelivered && published
      ? 'Seu pedido foi enviado à equipe e publicado no Feedbackland.'
      : discordDelivered
        ? 'A equipe recebeu seu pedido. A publicação no Feedbackland ainda não foi confirmada.'
        : 'Seu pedido foi publicado no Feedbackland. O envio à equipe ainda não foi confirmado.';
    return Response.json({ ok: true, message });
  }

  return Response.json({ ok: true });
}
