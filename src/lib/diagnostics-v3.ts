import { redactReportText } from './report-redaction';
import { readBody } from './request-body';
import type { APIContext } from 'astro';
import { z } from 'astro/zod';
import { claimDiagnosticPart, diagnosticPartStore, finishDiagnosticPart } from './diagnostic-part-state';
import {
  diagnosticSchema, diagnosticScreenshots, discordWebhook, error, feedbackFields, feedbackRequestError,
  maxDiagnosticBodyBytes, sendDiscordFeedback,
} from './feedback-delivery';

const diagnosticPartSchema = diagnosticSchema.extend({
  reportId: z.uuid().toLowerCase(),
  part: z.number().int().min(1).max(16),
  totalParts: z.number().int().min(2).max(16),
  log: z.string().min(1).max(1024 * 1024),
}).refine(({ part, totalParts, log, details, screenshot, screenshots }) => {
  if (part > totalParts) return false;
  const logBytes = new TextEncoder().encode(log).byteLength;
  if (part === 1) return Boolean(log.trim()) && logBytes <= 256 * 1024;
  return logBytes <= 1024 * 1024 &&
    details === undefined && screenshot === undefined && screenshots === undefined;
});

function pendingDelivery() {
  return error('A entrega desta parte ainda não foi confirmada.', 503, { 'Retry-After': '5' });
}

export async function deliverDiagnosticPart({ request, clientAddress }: APIContext) {
  const requestError = feedbackRequestError(request);
  if (requestError) return requestError;

  let input: unknown;
  try {
    const text = await readBody(request, maxDiagnosticBodyBytes);
    if (text === null) return error('O diagnóstico excede o tamanho permitido.', 413);
    input = JSON.parse(text);
  } catch {
    return error('Formato de envio inválido.', 400);
  }
  const result = diagnosticPartSchema.safeParse(input);
  if (!result.success || result.data.website) return error('Confira os campos e o tamanho dos anexos.', 400);

  const data = result.data;
  const { reportId, part, totalParts, log, screenshot, screenshots } = data;
  const images = diagnosticScreenshots(screenshots ?? (screenshot ? [screenshot] : []));
  if (images instanceof Response) return images;
  const confirmation = { ok: true, reportId, part };

  try {
    const endpoint = discordWebhook(request);
    const webhook = endpoint ? new URL(endpoint) : undefined;
    if (webhook) webhook.searchParams.set('wait', 'true');
    const store = diagnosticPartStore();
    const claim = await claimDiagnosticPart(store, clientAddress, reportId, part, totalParts);
    switch (claim.status) {
      case 'confirmed':
        return Response.json(confirmation);
      case 'first-required':
        return error('Envie e confirme a parte 1 antes de continuar.', 409);
      case 'total-conflict':
        return error('O total de partes não corresponde ao relatório iniciado.', 409);
      case 'rate-limited':
        return error('Muitos relatórios em pouco tempo. Aguarde um minuto e tente novamente.', 429,
          { 'Retry-After': '60' });
      case 'pending':
        return pendingDelivery();
    }

    if (!webhook) {
      await finishDiagnosticPart(store, claim.key, claim.etag, { totalParts, status: 'retryable' });
      return error('O envio de diagnóstico está temporariamente indisponível.', 503);
    }

    const progress = `Parte ${part} de ${totalParts}`;
    const fields = feedbackFields(data, data.subject);
    fields.unshift({ name: 'Identificador do relatório', value: reportId });
    const file = new File([redactReportText(log)], `diagnostico-streamer-space-parte-${part}.txt`, {
      type: 'text/plain;charset=utf-8',
    });
    const receipt = await sendDiscordFeedback(webhook, `Diagnóstico · Streamer Space · ${progress}`, fields, [file, ...images]);
    if (!receipt) return pendingDelivery();
    await finishDiagnosticPart(store, claim.key, claim.etag, {
      totalParts, status: receipt.ok ? 'confirmed' : 'retryable',
    });
    if (receipt.ok) return Response.json(confirmation);
    if (receipt.status === 429) {
      const seconds = Number(receipt.headers.get('Retry-After'));
      const retryAfter = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 5;
      return error('O Discord limitou os envios. Aguarde antes de tentar esta parte novamente.', 429,
        { 'Retry-After': String(retryAfter) });
    }
    return error('Não foi possível enviar esta parte ao Discord. Tente novamente em instantes.', 502);
  } catch {
    return error('O armazenamento de diagnósticos está temporariamente indisponível.', 503, { 'Retry-After': '5' });
  }
}
