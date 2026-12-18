import type { APIContext } from 'astro';
import { randomUUID } from 'node:crypto';
import { z } from 'astro/zod';
import { agencyDb } from './agencies';
import { desktopIdentity } from './desktop-jwt';
import { desktopOrigin, siteOrigin } from './desktop-origin';
import { deviceAttemptAllowed } from './device-sessions';
import { desktopFeedbackHistory, saveDesktopFeedback, saveIdeaUrl } from './desktop-feedback-history';
import { discordWebhook, publishFeatureRequest, sendDiscordFeedback } from './feedback-delivery';
import { feedbackMedia, mediaType } from './desktop-feedback-media';
import { redactReportText } from './report-redaction';

const MiB = 1024 * 1024;
const maxScreenshots = 10;
const maxScreenshotBytes = 2 * MiB;
const maxScreenshotsBytes = 3 * MiB;
const maxBodyBytes = 4 * MiB + 16 * 1024;
const maxAttachmentsBytes = 4 * MiB;
const maxRecordingBytes = 3 * MiB;
const privacyNoticeVersion = '2026-12-17';
const labels = { bug: 'Erro', idea: 'Ideia', question: 'Dúvida' };
const headers = { 'Cache-Control': 'private, no-store' };
const schema = z.object({
  ideaMedia: z.literal('public').optional(),
  category: z.enum(['bug', 'idea', 'question']),
  subject: z.string().refine(text => text.length <= 120).transform(text => text.trim()).default(''),
  message: z.string().refine(text => text.length <= 600 && Boolean(text.trim())).transform(text => text.trim()),
  email: z.union([z.literal(''), z.string().email().refine(email => Buffer.byteLength(email) <= 254)]).default(''),
  emailConsent: z.boolean().default(false),
  voiceConsent: z.boolean().default(false),
  privacyNoticeVersion: z.string().max(40).optional(),
  area: z.string().max(200).trim().regex(/^[^\r\n]+\s(?:·\s*)?[1-9]\d{0,4}\s*[×x]\s*[1-9]\d{0,4}$/u),
  element: z.string().max(1000).trim().regex(/^[^\x00-\x1f\x7f]*$/u).optional(),
  system: z.string().max(100).trim().min(1),
  version: z.string().max(40).trim().min(1),
  screenshots: z.array(z.unknown()).default([]),
});

let uploads = 0;

function failure(status: number, message: string) {
  return Response.json({ ok: false, message }, { status, headers });
}

function confirmedAccount(request: Request) {
  const token = /^Bearer ([A-Za-z0-9_.-]{1,8192})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  return token ? desktopIdentity(token) : Promise.resolve(null);
}

async function boundedBody(request: Request, maximum: number, signal: AbortSignal) {
  if (Number(request.headers.get('content-length')) > maximum) return null;
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > maximum) {
        cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

async function decodeRequest(request: Request, multipart: boolean, signal: AbortSignal) {
  const body = await boundedBody(request, maxBodyBytes, signal);
  if (!body) return failure(413, 'O envio excede 4 MiB. Reduza os anexos e tente novamente.');
  if (!multipart) {
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    if (data && (Object.hasOwn(data, 'video') || Object.hasOwn(data, 'animation'))) {
      return failure(400, 'Use multipart para enviar uma gravação.');
    }
    return { data, video: null, animation: null };
  }
  const contentType = request.headers.get('content-type')!;
  const match = /(?:^|;)\s*boundary=(?:"([^"\r\n]{1,70})"|([^;\s]{1,70})(?=\s*(?:;|$)))/i.exec(contentType);
  if (!match) return failure(400, 'Formato multipart inválido.');
  const boundary = Buffer.from('--' + (match[1] ?? match[2]));
  let offset = -1;
  let parts = 0;
  while ((offset = body.indexOf(boundary, offset + 1)) !== -1) {
    if (++parts > 32) return failure(413, 'O envio contém partes demais.');
  }
  const form = await new Response(body, { headers: { 'Content-Type': contentType } }).formData();
  const values = Object.create(null) as Record<string, unknown>;
  for (const name of ['category', 'ideaMedia', 'subject', 'message', 'email', 'emailConsent', 'voiceConsent', 'privacyNoticeVersion', 'area', 'element',
    'system', 'version', 'video', 'animation']) {
    const entries = form.getAll(name);
    if (entries.length > 1) return failure(400, 'O envio contém campos repetidos.');
    if (entries.length) values[name] = entries[0];
  }
  for (const name of ['emailConsent', 'voiceConsent']) {
    if (values[name] === 'true') values[name] = true;
    else if (values[name] === 'false') values[name] = false;
  }
  const { video, animation, ...text } = values;
  if ((video !== undefined && !(video instanceof File)) || (animation !== undefined && !(animation instanceof File))) {
    return failure(400, 'Formato de gravação inválido.');
  }
  return { data: { ...text, screenshots: form.getAll('screenshots') }, video, animation };
}

function decodeScreenshot(input: unknown) {
  if (typeof input !== 'string' || !input || input.length % 4 !== 0) return null;
  const padding = input.endsWith('==') ? 2 : input.endsWith('=') ? 1 : 0;
  if (input.length / 4 * 3 - padding > maxScreenshotBytes) return 'limit';
  const bytes = Buffer.from(input, 'base64');
  return bytes.toString('base64') === input ? bytes : null;
}

async function attachments(screenshots: unknown[], multipart: boolean, video: File | undefined | null,
  animation: File | undefined | null, signal: AbortSignal, voiceConsent: boolean) {
  if (screenshots.length > maxScreenshots) {
    return failure(413, 'O envio excede os limites de anexos.');
  }
  const files: File[] = [];
  const images: { bytes: Buffer<ArrayBuffer>; type: 'image/png' | 'image/jpeg' }[] = [];
  let total = 0;
  for (const input of screenshots) {
    if (multipart && !(input instanceof File)) return failure(400, 'Envie as capturas como arquivos.');
    const decoded = input instanceof File
      ? input.size > maxScreenshotBytes ? 'limit' : Buffer.from(await input.arrayBuffer())
      : decodeScreenshot(input);
    if (decoded === 'limit') return failure(413, 'Cada captura pode ter até 2 MiB.');
    if (!decoded) return failure(400, 'Formato de captura inválido.');
    total += decoded.length;
    if (total > maxScreenshotsBytes) return failure(413, 'As capturas podem somar até 3 MiB.');
    const type = mediaType(decoded);
    if (type !== 'image/png' && type !== 'image/jpeg') return failure(400, 'A captura deve ser PNG ou JPEG.');
    images.push({ bytes: decoded, type });
  }

  const recording = video ?? animation;
  if ((recording?.size ?? 0) > maxRecordingBytes) return failure(413, 'A gravação pode ter até 3 MiB.');
  if (total + (recording?.size ?? 0) > maxAttachmentsBytes) return failure(413, 'Os anexos podem somar até 4 MiB.');

  for (const [index, { bytes, type }] of images.entries()) {
    const image = await feedbackMedia(bytes, type, 'captura-' + (index + 1), signal);
    if (!(image instanceof File)) return failure(400, 'A captura deve ser PNG ou JPEG válido.');
    files.push(image);
  }
  if (recording) {
    const file = await feedbackMedia(Buffer.from(await recording.arrayBuffer()), video ? 'video/mp4' : 'image/gif',
      'gravacao', signal, voiceConsent);
    if (file === 'limit') return failure(413, 'A gravação excede a resolução ou duração permitida.');
    if (file === 'voice-consent') return failure(400, 'Autorize o envio da voz no aviso atual ou grave sem áudio.');
    if (!file) return failure(400, video ? 'Envie um MP4 H.264 com no máximo uma faixa de voz AAC.' : 'A gravação deve ser um GIF animado válido.');
    files.push(file instanceof File ? file : file.file);
    return { files, voice: !(file instanceof File) };
  }
  return { files, voice: false };
}

export async function desktopFeedbackGet(context: APIContext) {
  const { request, url } = context;
  if (!desktopOrigin(url)) return failure(404, 'Rota indisponível.');
  try {
    const account = await confirmedAccount(request);
    if (!account) return failure(401, 'Entre na sua conta para consultar os relatos.');
    const requested = url.searchParams.get('limit');
    const limit = requested && /^[1-9][0-9]{0,8}$/.test(requested) ? Math.min(Number(requested), 20) : 20;
    const reports = await desktopFeedbackHistory(account.id, limit);
    while (Buffer.byteLength(JSON.stringify({ reports })) > 256 * 1024) reports.pop();
    return Response.json({ reports }, { headers });
  } catch {
    return failure(503, 'O histórico está temporariamente indisponível.');
  }
}

async function sendDesktopFeedback(webhook: string, label: string,
  fields: { name: string; value: string }[], files: File[], signal: AbortSignal, persist: () => Promise<void>) {
  const destination = new URL(webhook);
  destination.searchParams.set('wait', 'true');
  const confirmed: string[] = [];
  try {
    const title = 'Feedback do desktop · ' + label;
    const batches = files.length > 10 ? [files.slice(0, 10), files.slice(10)] : [files];
    for (const [index, batch] of batches.entries()) {
      const response = await sendDiscordFeedback(destination, title, index ? fields.slice(0, 1) : fields, batch, signal);
      if (!response?.ok) {
        await response?.body?.cancel();
        throw Error('Entrega indisponível');
      }
      const message = await response.json();
      if (typeof message?.id !== 'string' || !/^\d{1,24}$/.test(message.id)) throw Error('Entrega sem confirmação');
      confirmed.push(message.id);
    }
    await persist();
    return true;
  } catch {
    await Promise.allSettled(confirmed.map(message => {
      const url = new URL(destination);
      url.searchParams.delete('wait');
      url.pathname = url.pathname.replace(/\/$/, '') + '/messages/' + message;
      return fetch(url, { method: 'DELETE', redirect: 'error', signal: AbortSignal.timeout(4000) })
        .then(response => response.body?.cancel());
    }));
    return false;
  }
}

export async function desktopFeedbackPost(context: APIContext) {
  const { request, url, clientAddress } = context;
  if (!desktopOrigin(url)) return failure(404, 'Rota indisponível.');
  if ((request.headers.get('origin') && request.headers.get('origin') !== url.origin) ||
      ['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site') ?? '')) {
    return failure(403, 'Origem inválida.');
  }
  const type = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json' && type !== 'multipart/form-data') return failure(415, 'Formato de envio inválido.');
  const webhook = process.env.DESKTOP_FEEDBACK_DISCORD_WEBHOOK || discordWebhook(request);
  if (!webhook) return failure(503, 'O envio de feedback está temporariamente indisponível.');
  if (uploads >= 2) return failure(429, 'Há muitos envios em andamento. Tente novamente em instantes.');
  uploads++;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(45_000)]);
  try {
    if (!await deviceAttemptAllowed('desktop-feedback:' + clientAddress, 5)) {
      return failure(429, 'Muitos envios em pouco tempo. Aguarde um minuto.');
    }
    const multipart = type === 'multipart/form-data';
    const input = await decodeRequest(request, multipart, signal).catch(() =>
      failure(signal.aborted ? 408 : 400, 'Não foi possível ler o envio.'));
    if (input instanceof Response) return input;
    const result = schema.safeParse(input.data);
    if (!result.success) return failure(400, 'Confira a categoria, os campos e os anexos.');
    const { category, subject, message, email, emailConsent, voiceConsent, area, element, system, version, screenshots } = result.data;
    const knownNotice = result.data.privacyNoticeVersion === privacyNoticeVersion;
    if ((category === 'idea' && input.video) || (category !== 'idea' && input.animation) || (voiceConsent && !input.video)) {
      return failure(400, 'Formato de gravação inválido para esta categoria.');
    }

    const account = await confirmedAccount(request);
    if (!account && (email || request.headers.has('authorization'))) {
      return failure(401, 'Entre na sua conta para confirmar a autoria do relato.');
    }
    if (email && (!emailConsent || !knownNotice)) return failure(400, 'Autorize separadamente o uso do e-mail no aviso atual.');
    if (email && account) {
      const [identity] = await agencyDb()`SELECT 1 FROM ss_agency_identities
        WHERE account_id=${account.id} AND email=${email.toLowerCase()}`;
      if (!identity) return failure(403, 'Use o e-mail verificado da sua conta para incluir contato.');
    }

    const media = await attachments(screenshots, multipart, input.video, input.animation, signal, voiceConsent && knownNotice);
    if (media instanceof Response) return media;
    if (signal.aborted) return failure(408, 'O tempo para receber o relato se esgotou.');

    const id = randomUUID();
    const safeSubject = redactReportText(subject);
    const fields = [
      { name: 'Identificador do relato', value: id },
      { name: 'Assunto', value: safeSubject || 'Sem título' },
      { name: 'Mensagem', value: redactReportText(message, true) },
      { name: 'Área do aplicativo', value: redactReportText(area) },
      { name: 'Sistema', value: redactReportText(system) },
      { name: 'Versão do app', value: redactReportText(version) },
    ];
    if (element) fields.push({ name: 'Elemento GPUI', value: redactReportText(element) });

    const deliverySignal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]);
    const delivered = await sendDesktopFeedback(webhook, labels[category], fields, media.files, deliverySignal, async () => {
      if (account || media.voice) {
        await saveDesktopFeedback(id, account?.id, safeSubject.slice(0, 120),
          email ? { address: email, notice: privacyNoticeVersion } : null, media.voice ? privacyNoticeVersion : null);
      }
    });
    if (!delivered) return failure(502, 'Não foi possível entregar o feedback. Tente novamente.');
    if (category === 'idea') {
      const ideaUrl = !import.meta.env.DEV && url.origin === siteOrigin &&
        redactReportText(message) === message && await publishFeatureRequest(message);
      if (ideaUrl && account) {
        await saveIdeaUrl(id, account.id, ideaUrl).catch(() => console.error('Falha ao registrar link da ideia.'));
      }
      return Response.json({ ok: true, published: Boolean(ideaUrl), ...(ideaUrl ? { ideaUrl } : {}) }, { status: 201, headers });
    }
    return Response.json({ ok: true }, { status: 201, headers });
  } catch {
    if (signal.aborted) return failure(408, 'O tempo para receber o relato se esgotou.');
    return failure(503, 'O envio de feedback está temporariamente indisponível.');
  } finally {
    uploads--;
  }
}
