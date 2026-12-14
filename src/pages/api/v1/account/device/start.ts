import type { APIRoute } from 'astro';
import { desktopOrigin, desktopNotFound } from '../../../../../lib/desktop-origin';
import { reply, startDevice } from '../../../../../lib/device';
import '../../../../../lib/local-env';

export const prerender = false;

async function readDeviceName(request: Request) {
  if (!request.body) return null;

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) {
        await reader.cancel();
        throw new Error('Corpo excede o limite');
      }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  if (!body) return null;

  const input = JSON.parse(body);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Corpo inválido');
  if (!Object.hasOwn(input, 'deviceName')) return null;
  if (typeof input.deviceName !== 'string') throw new Error('Nome inválido');

  const name = input.deviceName.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '').trim();
  if ([...name].length > 64) throw new Error('Nome excede o limite');
  return name || null;
}

export const POST: APIRoute = async context => {
  if (!desktopOrigin(context.url)) return desktopNotFound();
  let deviceName;
  try { deviceName = await readDeviceName(context.request); }
  catch { return reply(400); }
  try { return await startDevice(context.clientAddress, deviceName); }
  catch { return reply(503); }
};
