import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { SignJWT } from 'jose';

const endpoint = 'https://streamerspace.com.br/api/feedback/desktop';
const webhook = 'https://discord.example.test/api/webhooks/1/token';
const MiB = 1024 * 1024;
const options = { maxBuffer: 25 * MiB };
const image = execFileSync('ffmpeg', [
  '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1',
], options);
const jpeg = execFileSync('ffmpeg', [
  '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64', '-frames:v', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1',
], options);
function pngAtSize(size) {
  const extra = Buffer.alloc(size - image.length);
  extra.writeUInt32BE(extra.length - 12);
  extra.write('paDd', 4);
  extra.writeUInt32BE(crc32(extra.subarray(4, -4)), extra.length - 4);
  return Buffer.concat([image.subarray(0, -12), extra, image.subarray(-12)]);
}
function gif(size = '64x64', duration = 1) {
  return execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=' + size + ':r=5', '-t', String(duration), '-f', 'gif', 'pipe:1',
  ], options);
}
function mp4(extra = [], duration = 1) {
  return execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10', ...extra,
    '-t', String(duration), '-c:v', 'libx264', '-threads', '1',
    '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
  ], options);
}

test('feedback nativo pela rota Astro e contrato de histórico', async t => {
  const author = 'a'.repeat(64);
  const other = 'b'.repeat(64);
  const session = randomUUID();
  const key = '4'.repeat(64);
  const token = id => new SignJWT({ sid: session }).setProtectedHeader({ alg: 'HS256', typ: 'ss-desktop+jwt' })
    .setIssuer('urn:streamer-space:desktop').setAudience('urn:streamer-space:api').setSubject(id)
    .setIssuedAt().setExpirationTime('5m').sign(Buffer.from(key, 'hex'));
  const ownerToken = await token(author);
  const otherToken = await token(other);
  const database = 'postgres://test:test@mock.example.test/test';
  process.env.STREAMER_ACCOUNTS_DATABASE_URL = database;
  process.env.STREAMER_BENEFITS_DATABASE_URL = database;
  process.env.STREAMER_DEVICE_JWT_SECRET = key;
  process.env.DESKTOP_FEEDBACK_DISCORD_WEBHOOK = webhook;
  process.env.WEBHOOK_DISCORD = webhook;

  const boardId = randomUUID();
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const history = [];
  const deliveries = [];
  const posts = [];
  const deleted = [];
  const voiceConsents = [];
  let failAt = -1;
  let failInsert = false, offline = false;
  const result = (columns, rows) => Response.json({
    fields: columns.map(name => ({ name, dataTypeID: 25 })), rows,
  });

  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    if (url.href === 'https://streamerspace.feedbackland.com/api/feedback/create') {
      posts.push(JSON.parse(init.body));
      return posts.length !== 3 && posts.length !== 6 ? Response.json({ id: boardId }) : new Response(null, { status: 500 });
    }
    if (url.origin === new URL(webhook).origin) {
      if (init.method === 'DELETE') {
        deleted.push(url.pathname.split('/').at(-1));
        return new Response(null, { status: 204 });
      }
      if (url.searchParams.get('wait') !== 'true') return new Response(null, { status: 204 });
      if (deliveries.length === failAt) return Response.json({ error: 'detalhes internos' }, { status: 500 });
      const files = init.body instanceof FormData ? [...init.body.values()].filter(value => value instanceof File) : [];
      const payload = JSON.parse(init.body instanceof FormData ? init.body.get('payload_json') : init.body);
      deliveries.push({ payload, files: await Promise.all(files.map(async file => ({
        name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()),
      }))) });
      return Response.json({ id: String(deliveries.length) });
    }
    if (offline) throw Error('offline');
    assert.equal(url.hostname, 'api.example.test');
    const { query, params } = JSON.parse(init.body);
    if (query.includes('ss_device_limits')) return result(['attempts'], [['1']]);
    if (query.includes('ss_device_sessions')) {
      assert.equal(params[0], session);
      assert.ok([author, other].includes(params[1]));
      return result(['session'], [['active']]);
    }
    if (query.includes('ss_agency_identities')) {
      return result(['verified'], params[0] === author && params[1] === 'autor@example.test' ? [['1']] : []);
    }
    if (query.includes('INSERT INTO ss_desktop_feedback_voice_consents')) {
      voiceConsents.push(params);
      return result([], []);
    }
    if (query.includes('UPDATE ss_desktop_feedback')) {
      history.find(row => row.id === params[1] && row.account === params[2]).url = params[0];
      return result([], []);
    }
    if (query.includes('INSERT INTO ss_desktop_feedback')) {
      if (failInsert) return new Response(null, { status: 500 });
      assert.equal(params.length, 6);
      assert.equal(params[4], params[3] ? '2026-12-17' : null);
      assert.equal(params[5], String(Boolean(params[3])));
      assert.match(params[0], /^[a-f\d-]{36}$/);
      history.unshift({ id: params[0], account: params[1], subject: params[2], email: params[3], status: 'Recebido', reply: null });
      return result([], []);
    }
    if (query.includes('FROM ss_desktop_feedback')) {
      assert.match(query, /WHERE account_id=\$1 ORDER BY created_at DESC, id DESC LIMIT \$2/);
      return result(['subject', 'status', 'reply', 'idea_url'], history.filter(row => row.account === params[0])
        .slice(0, Number(params[1])).map(row => [row.subject, row.status, row.reply, row.url ?? null]));
    }
    assert.fail('Consulta inesperada');
  };

  const { createHandler } = await import('../.netlify/build/entry.mjs');
  const route = createHandler({});
  const base = { category: 'bug', subject: 'Som', message: 'Uma descrição', area: 'Painel · 1200×800',
    element: 'Dashboard[1] > Button[2]', system: 'Linux', version: '1.60.2', privacyNoticeVersion: '2026-12-17' };
  const call = async (status, { data, form, authorization, method = 'POST', query = '' } = {}) => {
    const headers = new Headers();
    if (data) headers.set('Content-Type', 'application/json');
    if (authorization) headers.set('Authorization', 'Bearer ' + authorization);
    const request = new Request(endpoint + query, {
      method, headers, body: data ? JSON.stringify(data) : form,
    });
    const response = await route(request, { ip: '192.0.2.1' });
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    if (status === 201) assert.equal(payload.ok, true);
    if (status >= 400) {
      assert.equal(payload.ok, false);
      assert.equal(typeof payload.message, 'string');
      assert.doesNotMatch(payload.message, /detalhes internos|example\.test/);
    }
    return payload;
  };

  const multipart = (category, field, bytes, images = []) => {
    const form = new FormData();
    for (const [name, value] of Object.entries({ ...base, category })) form.set(name, value);
    for (const bytes of images) form.append('screenshots', new File([bytes], 'imagem'));
    form.set(field, new File([bytes], 'gravacao'));
    return form;
  };

  offline = true;
  await call(503, { method: 'GET', authorization: ownerToken });
  await call(503, { data: base });
  offline = false;
  assert.equal(deliveries.length, 0);
  await call(401, { method: 'GET' });
  await call(401, { data: base, authorization: 'invalid' });
  await call(401, { method: 'GET', authorization: 'invalid' });
  assert.deepEqual(await call(200, { method: 'GET', authorization: ownerToken }), { reports: [] });
  await call(201, { data: { ...base, screenshots: [image.toString('base64'), jpeg.toString('base64')] } });
  assert.equal(history.length, 0);
  assert.deepEqual(deliveries[0].files.map(file => file.bytes), [image, jpeg]);
  assert.ok(deliveries[0].payload.embeds[0].fields.some(field => field.value === base.element));
  const animation = gif();
  await call(201, { form: multipart('idea', 'animation', animation, [image]) });
  assert.deepEqual(deliveries[1].files.map(file => file.type), ['image/png', 'image/gif']);
  assert.deepEqual(deliveries[1].files[1].bytes, animation);
  const video = mp4();
  await call(201, { form: multipart('question', 'video', video) });
  assert.deepEqual(deliveries[2].files[0].bytes, video);
  const padding = Buffer.alloc(3 * MiB - video.length);
  padding.writeUInt32BE(padding.length);
  padding.write('free', 4);
  const maxVideo = Buffer.concat([video, padding]);
  await call(201, { form: multipart('bug', 'video', maxVideo, [pngAtSize(MiB)]) });
  assert.equal(deliveries[3].files.reduce((sum, file) => sum + file.bytes.length, 0), 4 * MiB);
  await call(413, { form: multipart('bug', 'video', maxVideo, [pngAtSize(MiB + 1)]) });
  await call(413, { form: multipart('bug', 'video', Buffer.concat([maxVideo, Buffer.alloc(1)])) });
  await call(201, { data: { ...base,
    screenshots: [pngAtSize(2 * MiB), pngAtSize(MiB)].map(bytes => bytes.toString('base64')),
    message: 'Gravação: https://www.youtube.com/watch?v=abcdefghijk&si=suprimir',
  } });
  assert.match(JSON.stringify(deliveries.at(-1).payload), /https:\/\/www\.youtube\.com\/watch\?v=abcdefghijk/);
  assert.doesNotMatch(JSON.stringify(deliveries.at(-1).payload), /suprimir/);
  await call(400, { form: multipart('idea', 'video', video) });
  await call(400, { form: multipart('question', 'animation', animation) });
  const withVoice = mp4(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-c:a', 'aac']);
  await call(400, { form: multipart('bug', 'video', withVoice) });
  const abusive = multipart('bug', 'video', withVoice);
  abusive.set('voiceConsent', 'yes');
  await call(400, { form: abusive });
  const unconsented = multipart('question', 'video', withVoice);
  unconsented.set('voiceConsent', 'false');
  await call(400, { form: unconsented });
  const oldNotice = multipart('bug', 'video', withVoice);
  oldNotice.set('voiceConsent', 'true');
  oldNotice.set('privacyNoticeVersion', 'anterior');
  await call(400, { form: oldNotice });
  for (const category of ['bug', 'question']) {
    const consented = multipart(category, 'video', withVoice);
    consented.set('voiceConsent', 'true');
    await call(201, { form: consented });
    assert.deepEqual(deliveries.at(-1).files[0].bytes, withVoice);
  }
  assert.equal(voiceConsents.length, 2);
  assert.equal(history.length, 0);
  const ideaWithVoiceConsent = multipart('idea', 'animation', animation);
  ideaWithVoiceConsent.set('voiceConsent', 'true');
  await call(400, { form: ideaWithVoiceConsent });
  await call(400, { form: multipart('bug', 'video', animation) });
  await call(413, { form: multipart('idea', 'animation', gif('482x272')) });
  await call(413, { form: multipart('idea', 'animation', gif('32x32', 16)) });
  await call(413, { form: multipart('bug', 'video', mp4([], 16)) });
  await call(413, { form: multipart('idea', 'animation', Buffer.alloc(4 * MiB + 1)) });
  await call(413, { form: multipart('question', 'video', Buffer.alloc(4 * MiB + 1)) });
  await call(413, { data: { ...base, screenshots: Array(11).fill('AAAA') } });
  await call(400, { data: { ...base, screenshots: ['data:image/png;base64,' + image.toString('base64')] } });
  await call(413, { data: { ...base, screenshots: [Buffer.alloc(2 * MiB + 1).toString('base64')] } });
  const paddedPng = Buffer.concat([image.subarray(0, -12), Buffer.alloc(2 * MiB - image.length), image.subarray(-12)]);
  await call(413, { data: { ...base, screenshots: [paddedPng, paddedPng.subarray(0, MiB + 1)].map(bytes => bytes.toString('base64')) } });
  await call(400, { data: { ...base, subject: '😀'.repeat(61) } });
  await call(400, { data: { ...base, message: '😀'.repeat(301) } });
  await call(400, { data: { ...base, area: 'Painel' } });
  await call(401, { data: { ...base, email: 'autor@example.test' } });
  await call(400, { data: { ...base, email: 'autor@example.test' }, authorization: ownerToken });
  await call(400, { data: { ...base, email: 'autor@example.test', emailConsent: true, privacyNoticeVersion: 'anterior' },
    authorization: ownerToken });
  await call(403, { data: { ...base, email: 'autor@example.test', emailConsent: true }, authorization: otherToken });
  await call(201, { data: { ...base, message: 'Contato: autor@example.test', email: 'autor@example.test', emailConsent: true },
    authorization: ownerToken });
  assert.equal(history[0].email, 'autor@example.test');
  assert.doesNotMatch(JSON.stringify(deliveries.at(-1).payload), /autor@example\.test|Contato verificado/i);
  const { subject: _, element: __, ...withoutTitle } = base;
  await call(201, { data: withoutTitle, authorization: ownerToken });
  history[1].status = 'Em análise';
  history[1].reply = 'Estamos verificando.';
  assert.deepEqual(await call(200, { method: 'GET', authorization: ownerToken }), {
    reports: [{ subject: '', status: 'Recebido' }, { subject: 'Som', status: 'Em análise', reply: 'Estamos verificando.' }],
  });
  assert.deepEqual(await call(200, { method: 'GET', authorization: otherToken, query: '?email=autor@example.test' }), { reports: [] });
  assert.deepEqual(await call(200, { method: 'GET', authorization: ownerToken, query: '?limit=1' }), {
    reports: [{ subject: '', status: 'Recebido' }],
  });
  failAt = deliveries.length;
  await call(502, { form: multipart('idea', 'animation', animation, [image]), authorization: ownerToken });
  assert.equal(history.length, 2);
  failAt = deliveries.length + 1;
  await call(502, { form: multipart('idea', 'animation', animation, Array(10).fill(image)), authorization: ownerToken });
  assert.deepEqual(deleted, [String(deliveries.length)]);
  assert.equal(history.length, 2);
  failAt = -1;
  assert.equal(posts.length, 1);
  assert.equal(posts[0].description, base.message);
  const idea = { ...base, category: 'idea', message: 'Tema <escuro> & claro' };
  await call(201, { data: { ...base, publication: 'yes' } });
  assert.equal((await call(201, { data: { ...idea, message: 'Contato autor@example.test' } })).published, false);
  assert.equal((await call(201, { data: idea })).published, true);
  assert.deepEqual(posts.slice(1), [{ orgId: '14b4dfd3-ea4b-44a1-a3fb-b2eaf3441035', description: 'Tema &lt;escuro&gt; &amp; claro' }]);
  const publicIdea = multipart('idea', 'animation', animation);
  assert.equal((await call(201, { form: publicIdea })).published, false);
  assert.equal(posts.length, 3);
  assert.equal(posts[2].description, base.message);
  failInsert = true;
  await call(502, { data: base, authorization: ownerToken });
  assert.equal(deleted.at(-1), String(deliveries.length));
  assert.equal(history.length, 2);

  failInsert = false;
  const expected = { ok: true, published: true, ideaUrl: 'https://streamerspace.feedbackland.com/' + boardId };
  const marked = { ...idea, ideaMedia: 'public', screenshots: [image.toString('base64')] };
  await call(400, { data: { ...marked, screenshots: ['bad'] } });
  await call(400, { data: { ...marked, ideaMedia: 'yes' } });
  assert.deepEqual(await call(201, { data: marked, authorization: ownerToken }), expected);
  assert.deepEqual(posts[3], posts[1]);
  assert.deepEqual(deliveries.at(-1).files.map(file => file.bytes), [image]);
  assert.equal((await call(200, { method: 'GET', authorization: ownerToken })).reports[0].ideaUrl, expected.ideaUrl);
  assert.deepEqual((await call(200, { method: 'GET', authorization: otherToken })).reports, []);
  const animated = multipart('idea', 'animation', animation, [image]);
  animated.set('ideaMedia', 'public');
  assert.deepEqual(await call(201, { form: animated }), expected);
  assert.deepEqual(posts[4], { orgId: posts[1].orgId, description: base.message });
  assert.deepEqual(deliveries.at(-1).files.map(file => file.bytes), [image, animation]);
  assert.deepEqual(await call(201, { data: marked }), { ok: true, published: false });
  assert.deepEqual(deliveries.at(-1).files.map(file => file.bytes), [image]);

  const web = await route(new Request(new URL('/api/feedback', endpoint), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: 'feature', publication: 'yes', message: idea.message }),
  }), { ip: '192.0.2.2' });
  assert.equal((await web.json()).ideaUrl, expected.ideaUrl);

  for (const [path, data] of [
    ['/api/feedback', { category: 'bug', message: 'Regressão do formulário web' }],
    ['/api/diagnostics/v2', { ...base, log: 'Diagnóstico sintético', message: 'Regressão do diagnóstico v2' }],
  ]) {
    const response = await route(new Request(new URL(path, endpoint), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    }), { ip: '192.0.2.2' });
    assert.equal(response.status, 200, await response.text());
  }
});
