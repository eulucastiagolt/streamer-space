import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';

const KiB = 1024;
const MiB = 1024 * KiB;
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aA1sAAAAASUVORK5CYII=';
const base = {
  category: 'bug', subject: 'Diagnóstico sintético', message: 'Partes de um diagnóstico sintético',
  version: 'qa', system: 'QA', area: 'QA', log: 'Log sintético', totalParts: 3,
};

test('diagnósticos multipartes pela função Netlify', { timeout: 15000 }, async t => {
  const blobs = new Map();
  const accepted = [];
  const calls = [];
  let version = 0;
  let rejectPart;
  let uncertainPart;
  let pauseDelivery;
  let onRequest;
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/webhook') {
        const form = await new Response(ReadableStream.from(request), {
          headers: { 'Content-Type': request.headers['content-type'] },
        }).formData();
        const payload = JSON.parse(form.get('payload_json'));
        const { title, fields } = payload.embeds[0];
        if (title.includes('Parte ')) assert.equal(url.searchParams.get('wait'), 'true');
        const id = fields.find(field => field.name === 'Identificador do relatório')?.value;
        const part = Number(title.match(/Parte (\d+)/)?.[1]);
        calls.push({ id, part });
        const pause = pauseDelivery;
        if (pause) {
          pauseDelivery = undefined;
          onRequest();
          await pause;
        }
        if (part === rejectPart) {
          rejectPart = undefined;
          return response.writeHead(500).end();
        }
        accepted.push({ id, part, title, fields, payload, form });
        if (part === uncertainPart) return response.destroy();
        return response.writeHead(204).end();
      }

      const key = url.pathname;
      const entry = blobs.get(key);
      if (request.method === 'GET') {
        if (!entry) return response.writeHead(404).end();
        return response.writeHead(200, { ETag: entry.etag }).end(entry.body);
      }
      assert.equal(request.method, 'PUT');
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const stored = blobs.get(key);
      const matches = request.headers['if-none-match'] === '*' ? !stored :
        stored && request.headers['if-match'] === stored.etag;
      if (!matches) return response.writeHead(412).end();
      const etag = '"' + ++version + '"';
      blobs.set(key, { etag, body: Buffer.concat(chunks) });
      return response.writeHead(200, { ETag: etag }).end();
    } catch (cause) {
      t.diagnostic(String(cause));
      response.writeHead(500).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  process.env.WEBHOOK_DISCORD = origin + '/webhook';
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({
    siteID: 'test', token: 'test', edgeURL: origin, uncachedEdgeURL: origin,
  })).toString('base64');
  const { createHandler } = await import('../.netlify/build/entry.mjs');
  let handler = createHandler({});

  async function post(body, status, { path = '/v3', ip = '192.0.2.1' } = {}) {
    const request = new Request('https://streamerspace.com.br/api/diagnostics' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const response = await handler(request, { ip });
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    if (status === 200 && path === '/v3') {
      assert.deepEqual(payload, { ok: true, reportId: body.reportId, part: body.part });
    }
    return payload;
  }

  const reportId = randomUUID();
  const report = { ...base, reportId };
  const firstLog = 'é'.repeat(128 * KiB);
  const nextLog = 'é'.repeat(512 * KiB);
  await post({ ...report, part: 2 }, 409);
  await post({ ...report, part: 1, log: firstLog + 'x' }, 400);
  await post({ ...report, part: 1, screenshots: Array(5).fill(png) }, 400);
  const largePng = size => {
    const bytes = Buffer.alloc(size);
    Buffer.from(png, 'base64').copy(bytes);
    return bytes.toString('base64');
  };
  await post({ ...report, part: 1, screenshots: [largePng(2 * MiB + 1)] }, 400);
  await post({ ...report, part: 1, screenshots: [largePng(2 * MiB), largePng(MiB), png] }, 413);
  assert.equal(calls.length, 0);

  const first = { ...report, part: 1, log: firstLog, details: 'Detalhes do teste', screenshots: [png, png] };
  const second = { ...report, part: 2, log: nextLog };
  await post(first, 200);
  const firstMessage = accepted[0];
  assert.equal(firstMessage.id, reportId);
  assert.match(firstMessage.title, /Parte 1 de 3/);
  assert.ok(firstMessage.fields.some(field => field.value === first.details));
  assert.deepEqual(firstMessage.payload.attachments.map(file => file.filename),
    ['diagnostico-streamer-space-parte-1.txt', 'captura-1.png', 'captura-2.png']);
  assert.equal(await firstMessage.form.get('files[0]').text(), firstLog);
  assert.deepEqual(Buffer.from(await firstMessage.form.get('files[1]').arrayBuffer()), Buffer.from(png, 'base64'));

  const restarted = await import('../.netlify/build/entry.mjs?restart');
  handler = restarted.createHandler({});
  await post(first, 200);
  assert.equal(calls.length, 1);
  await post({ ...second, details: '' }, 400);
  await post({ ...second, screenshots: [] }, 400);
  await post({ ...second, screenshot: null }, 400);
  await post({ ...second, log: nextLog + 'x' }, 400);
  await post({ ...second, totalParts: 4 }, 409);

  for (let index = 0; index < 4; index++) {
    await post({ ...report, reportId: randomUUID(), part: 1 }, 200);
  }
  await post({ ...report, reportId: randomUUID(), part: 1 }, 429);
  rejectPart = 2;
  await post(second, 502);
  await post(second, 200);
  const secondMessage = accepted.find(message => message.id === reportId && message.part === 2);
  assert.match(secondMessage.title, /Parte 2 de 3/);
  assert.deepEqual(secondMessage.payload.attachments, [{ id: 0, filename: 'diagnostico-streamer-space-parte-2.txt' }]);
  assert.equal(await secondMessage.form.get('files[0]').text(), nextLog);
  await post(second, 200, { ip: '192.0.2.2' });
  assert.equal(calls.filter(call => call.id === reportId && call.part === 2).length, 2);

  const third = { ...report, part: 3 };
  const entered = new Promise(resolve => { onRequest = resolve; });
  let resume;
  pauseDelivery = new Promise(resolve => { resume = resolve; });
  const pending = post(third, 200);
  await Promise.race([entered, pending]);
  try {
    await post(third, 503);
  } finally {
    resume();
    await pending;
  }
  await post(third, 200);
  assert.equal(calls.filter(call => call.id === reportId && call.part === 3).length, 1);

  const uncertain = { ...report, reportId: randomUUID(), part: 1 };
  uncertainPart = 1;
  await post(uncertain, 503, { ip: '192.0.2.2' });
  await post(uncertain, 503, { ip: '192.0.2.2' });
  assert.equal(calls.filter(call => call.id === uncertain.reportId).length, 1);
  uncertainPart = undefined;

  await post({ ...base, screenshot: png }, 200, { path: '' });
  await post({ ...base, screenshots: [png, png] }, 200, { path: '/v2' });
  assert.equal(accepted.at(-2).form.get('files[1]').name, 'captura-1.png');
  assert.equal(accepted.at(-1).form.get('files[2]').name, 'captura-2.png');
  const automatic = 'Relatório automático sem logs, anexos ou detalhes livres.';
  await post({ ...base, log: automatic, details: '', screenshots: [] }, 200, { path: '/v2' });
  assert.equal(await accepted.at(-1).form.get('files[0]').text(), automatic);
  assert.equal(accepted.at(-1).form.has('files[1]'), false);
  await post({ ...base, log: 'accessToken="fixture-secret"\nAuthorization: Bearer fixture-bearer',
    details: 'Pessoa visitor@example.test' }, 200, { path: '/v2' });
  assert.doesNotMatch(await accepted.at(-1).form.get('files[0]').text(), /fixture-secret|fixture-bearer/);
  assert.doesNotMatch(JSON.stringify(accepted.at(-1).fields), /visitor@example.test/);
  assert.deepEqual(accepted.at(-1).payload.allowed_mentions, { parse: [] });
});
