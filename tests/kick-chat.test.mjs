import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';

test('receptor Kick e consultas autenticadas pelo adaptador Netlify', { timeout: 10000 }, async t => {
  const entries = new Map();
  let version = 0;
  let conflicts = 0;
  let syncReads;
  const storage = createServer(async (request, response) => {
    if (request.method === 'GET') {
      const entry = entries.get(request.url);
      if (syncReads) await syncReads();
      if (!entry) return response.writeHead(404).end();
      return response.writeHead(200, { ETag: entry.etag }).end(entry.body);
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const entry = entries.get(request.url);
    const matches = request.headers['if-none-match'] === '*' ? !entry : request.headers['if-match'] === entry?.etag;
    if (!matches) {
      conflicts++;
      return response.writeHead(412).end();
    }
    const etag = '"' + ++version + '"';
    entries.set(request.url, { body: Buffer.concat(chunks), etag });
    return response.writeHead(200, { ETag: etag }).end();
  });
  storage.listen(0, '127.0.0.1');
  await once(storage, 'listening');
  t.after(() => {
    storage.closeAllConnections();
    return new Promise(resolve => storage.close(resolve));
  });

  const tokenA = '1'.repeat(64);
  const tokenB = '2'.repeat(64);
  const hash = token => createHash('sha256').update(token).digest('hex');
  process.env.KICK_CHAT_CHANNELS = JSON.stringify({ 123: hash(tokenA), 456: hash(tokenB) });
  const origin = 'http://127.0.0.1:' + storage.address().port;
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({
    siteID: 'test', token: 'test', edgeURL: origin, uncachedEdgeURL: origin,
  })).toString('base64');
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const fetchLocal = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (input, options) => String(input) === 'https://api.kick.com/public/v1/public-key'
    ? Promise.resolve(Response.json({ data: { public_key: publicKey.export({ type: 'spki', format: 'pem' }) } }))
    : fetchLocal(input, options));
  const { createHandler } = await import('../.netlify/build/entry.mjs');
  const handler = createHandler({});
  const site = 'https://streamerspace.com.br';

  function webhook(channel, number, { alter = false, sentAt = Date.now(), type = 'chat.message.sent' } = {}) {
    const eventId = '01MD3HTP3EGS5MK5B0DEQ' + String(number).padStart(5, '0');
    const timestamp = new Date(sentAt).toISOString();
    const body = JSON.stringify({ broadcaster: { user_id: channel }, sender: { username: 'Teste' },
      message_id: String(number), content: `olá ${channel}` }, null, 2) + '\n';
    const signature = sign('sha256', Buffer.from(`${eventId}.${timestamp}.${body}`), privateKey).toString('base64');
    return new Request(site + '/api/kick/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'kick-event-message-id': eventId,
        'kick-event-message-timestamp': timestamp,
        'kick-event-signature': signature,
        'kick-event-type': type,
        'kick-event-version': '1',
      },
      body: alter ? body.trim() : body,
    });
  }

  const send = request => handler(request, {});
  const poll = (channel, token, after = 0) => send(new Request(site + `/api/kick/chat/${channel}?after=${after}`, {
    headers: token ? { Authorization: 'Bearer ' + token } : undefined,
  }));

  assert.equal((await send(webhook(123, 1, { alter: true }))).status, 401);
  assert.equal(entries.size, 0);
  const request = webhook(123, 1);
  const results = await Promise.all([send(request.clone()), send(request)]);
  assert.deepEqual(results.map(result => result.status), [204, 204]);
  assert.equal(version, 1);
  assert.equal((await send(webhook(123, 2))).status, 204);
  assert.equal((await send(webhook(456, 3))).status, 204);
  assert.equal((await send(webhook(789, 4))).status, 204);
  assert.equal((await send(webhook(123, 5, { sentAt: Date.now() - 301_000 }))).status, 204);
  assert.equal((await send(webhook(123, 6, { type: 'channel.followed' }))).status, 204);
  assert.equal(entries.size, 2);
  assert.equal(version, 3);

  assert.equal((await poll(123)).status, 401);
  assert.equal((await poll(456, tokenA)).status, 403);
  assert.equal((await poll(123, tokenB)).status, 403);
  assert.equal((await poll(789, tokenA)).status, 403);
  const first = await poll(123, tokenA);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  const a = await first.json();
  assert.equal(a.cursor, 2);
  assert.deepEqual(a.events.map(({ id, body }) => ({ id, body })), [
    { id: '1', body: 'olá 123' }, { id: '2', body: 'olá 123' },
  ]);
  assert.deepEqual((await (await poll(456, tokenB)).json()).events.map(event => event.body), ['olá 456']);
  assert.deepEqual(await (await poll(123, tokenA, a.cursor)).json(), { cursor: 2, events: [] });
  assert.equal((await poll(123, tokenA, 100)).status, 409);

  let firstRead;
  syncReads = () => {
    if (!firstRead) return new Promise(resolve => { firstRead = resolve; });
    syncReads = undefined;
    firstRead();
  };
  const concurrent = await Promise.all([send(webhook(123, 7)), send(webhook(123, 8))]);
  assert.deepEqual(concurrent.map(result => result.status), [204, 204]);
  assert.ok(conflicts > 0);
  const remaining = await (await poll(123, tokenA, a.cursor)).json();
  assert.equal(remaining.cursor, 4);
  assert.deepEqual(remaining.events.map(event => event.id).sort(), ['7', '8']);
});
