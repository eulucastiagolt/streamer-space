import { fixture } from './fixture.mjs'
import { Client } from '@neondatabase/serverless'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { accountId } from '../src/lib/streamer-account.ts'
import { live, overlayApi } from '../src/lib/overlay-api.ts'
import { worker, sweep } from '../src/lib/overlay-worker.ts'

const { GET } = await import('../src/pages/o/[id].ts')
const online = process.env.TEST_OVERLAY_WORKER === 'yes'
async function setup(t, production = false) {
  const { db, login } = await fixture(t)
  t.mock.method(Client.prototype, 'connect', async () => {})
  t.mock.method(Client.prototype, 'end', async () => {})
  t.mock.method(Client.prototype, 'query', async function (q, p) {
    if (q === 'BEGIN') {
      const ready = Promise.withResolvers()
      this.done = Promise.withResolvers()
      this.tx = db.transaction(async (tx) => {
        this.connectionTest = tx
        ready.resolve()
        await this.done.promise
      })
      return ready.promise
    }
    if (q === 'COMMIT' || q === 'ROLLBACK') {
      this.done.resolve()
      return this.tx
    }
    return this.connectionTest.query(q, p)
  })
  const subject = randomUUID(),
    issuer = 'https://test.invalid',
    owner = accountId(issuer, subject)
  Object.assign(process.env, {
    STREAMER_WEB_AUTH_ISSUER: issuer,
    OVERLAY_WORKER: 'staging',
    CONTEXT: 'branch-deploy',
  })
  await db.exec(`CREATE TABLE ss_device_limits(bucket text PRIMARY KEY,attempts integer,resets_at timestamptz);
    CREATE SCHEMA neon_auth; CREATE TABLE neon_auth."user"(id uuid PRIMARY KEY,banned boolean);`)
  if (production) {
    process.env.CONTEXT = 'production'
    process.env.OVERLAY_PRODUCTION_ISSUER = 'd'.repeat(64)
    t.after(() => {
      delete process.env.OVERLAY_PRODUCTION_ISSUER
    })
  }
  const migration = readFileSync(
    production
      ? '../db/migrations/039-overlay-revocations.sql'
      : '../db/homologacao/overlay-worker.sql',
    'utf8',
  )
  await db.exec(migration)
  await db.exec(migration)
  const A = await login('a', owner),
    B = await login('b')
  await db.query('INSERT INTO neon_auth."user" VALUES ($1,false)', [subject])
  if (!production)
    await db.query('INSERT INTO ss_overlay_pilots VALUES ($1,$2)', [
      owner,
      subject,
    ])
  const api = (method, path, token = A, origin = live) =>
    overlayApi(
      new Request(live + path, {
        method,
        headers: { authorization: 'Bearer ' + token, origin },
      }),
    )
  const link = await api('PUT', '/links/by-slot/chat-principal')
  assert.equal(link.status, 201)
  const { id, url } = await link.json()
  const credential = '/links/' + id + '/credential'
  const ticket = (role, token, origin) =>
    api('POST', '/api/v1/overlays/' + id + '/' + role, token, origin)
  return { db, login, A, B, api, id, url, credential, ticket }
}

test('controle de acesso, rotação concorrente e repetição de revogação', async (t) => {
  process.env.OVERLAY_STAGING_ISSUER = 'mock'
  const { db, B, api, id, url, credential, ticket } = await setup(t)
  const token = url.split('#')[1]
  const started = Promise.withResolvers(),
    release = Promise.withResolvers()
  let failed = true
  const actions = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.startsWith(worker + '/rooms/' + id + '/'))
    assert.deepEqual(options.headers, { Authorization: 'Bearer mock' })
    const action = url.split('/').pop()
    actions.push(action)
    if (action === 'revoke')
      return new Response(null, { status: failed ? 503 : 204 })
    started.resolve()
    await release.promise
    return Response.json({
      ticket: 'a'.repeat(64) + '.' + 'b'.repeat(64),
      expiresIn: 60,
      ignored: true,
    })
  })
  assert.equal((await ticket('publisher', B)).status, 403)
  assert.equal(
    (await ticket('receiver', token, 'https://invalid.test')).status,
    403,
  )
  assert.equal((await ticket('receiver', 'a'.repeat(43))).status, 403)
  assert.equal(
    (await api('POST', '/api/v1/overlays/' + id.toUpperCase() + '/publisher'))
      .status,
    400,
  )
  assert.equal((await api('PUT', '/links/by-slot/other')).status, 403)
  process.env.CONTEXT = 'production'
  assert.equal((await ticket('publisher')).status, 404)
  process.env.CONTEXT = 'branch-deploy'
  const issuing = ticket('receiver', token)
  await started.promise
  const rotating = api('POST', credential)
  release.resolve()
  const issued = await issuing
  assert.equal(issued.headers.get('cache-control'), 'no-store')
  assert.deepEqual(Object.keys(await issued.json()), ['ticket', 'expiresIn'])
  assert.equal((await rotating).status, 503)
  assert.deepEqual(actions, ['receiver', 'revoke'])
  assert.equal((await ticket('receiver', token)).status, 403)
  assert.equal((await ticket('publisher')).status, 503)
  failed = false
  await sweep()
  assert.equal((await ticket('publisher')).status, 200)
  await db.exec('UPDATE neon_auth."user" SET banned=true')
  await sweep()
  assert.equal((await ticket('publisher')).status, 403)
  assert.equal(actions.at(-1), 'revoke')
  await db.exec('UPDATE neon_auth."user" SET banned=false')
  assert.equal((await api('POST', credential)).status, 200)
  await db.exec('DELETE FROM ss_overlay_pilots')
  assert.equal((await ticket('publisher')).status, 403)
  await sweep()
  assert.equal(
    (await db.query('SELECT * FROM ss_overlay_revocations')).rows.length,
    0,
  )
})

test(
  'Worker real, duas fontes e página de homologação',
  { skip: !online },
  async (t) => {
    process.env.OVERLAY_STAGING_ISSUER = readFileSync(
      process.env.ISSUER_FILE,
      'utf8',
    ).trim()
    const { id, url, api, credential, ticket } = await setup(t)
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM || '/usr/lib/chromium/chromium',
    })
    t.after(() => browser.close())
    const ctx = await browser.newContext()
    ctx.setDefaultTimeout(25000)
    let calls = 0
    await ctx.route(live + '/**', async (route) => {
      const req = route.request()
      if (req.url() === live + '/test')
        return route.fulfill({
          contentType: 'text/html',
          body: '<main></main>',
        })
      const res =
        req.method() === 'GET'
          ? GET({ url: new URL(req.url()), params: { id } })
          : await overlayApi(
              new Request(req.url(), {
                method: 'POST',
                headers: await req.allHeaders(),
              }),
            )
      if (req.method() === 'POST') calls++
      await route.fulfill({
        status: res.status,
        headers: Object.fromEntries(res.headers),
        body: await res.text(),
      })
    })
    const pages = await Promise.all([ctx.newPage(), ctx.newPage()])
    const pub = await ctx.newPage()
    const check = async (text) =>
      Promise.all(
        pages.map((page) =>
          page.waitForFunction((t) => {
            const value = document.querySelector('main').textContent
            return t ? value.endsWith(t) : !value
          }, text),
        ),
      )
    try {
      for (const page of pages) await page.goto(url)
      await pub.goto(live + '/test')
      await pub.addScriptTag({ path: 'publisher.js' })
      const start = async (text) => {
        const grant = await ticket('publisher')
        assert.equal(grant.status, 200)
        await pub.evaluate(
          ([signal, id, grant, text]) => {
            window.app = publish(signal, id, grant)
            app.post(text)
          },
          [
            worker.replace('https:', 'wss:') + '/rooms/' + id + '/signal',
            id,
            await grant.json(),
            text,
          ],
        )
        await check(text)
      }
      await start('início')
      await pub.evaluate(() => {
        for (let i = 1; i <= 500; i++) app.post('teste ' + i)
      })
      await check('teste 500')
      for (const page of pages)
        assert.equal(await page.locator('main div').count(), 60)
      await pub.evaluate(() => app.deleteLast())
      await check('teste 499')
      await pub.evaluate(() => app.close())
      await check('')
      await start('retorno')
      assert.equal((await api('POST', credential)).status, 200)
      await check('')
      assert.equal((await ticket('receiver', url.split('#')[1])).status, 403)
      console.log('Pedidos de receptor:', calls)
    } finally {
      await api('DELETE', credential)
    }
  },
)

test('renovação, lease e encerramentos do receptor', async () => {
  const { runInNewContext } = await import('node:vm')
  for (const code of [4001, 4002, 4003, 1009]) {
    let timer,
      retry,
      now = 0,
      count = 0
    const sockets = [],
      sent = []
    class Socket {
      readyState = 1
      protocol = 'ss-v1'
      constructor(url, protocols) {
        sockets.push({ socket: this, protocols })
      }
      send(value) {
        sent.push(value)
      }
      close() {
        this.readyState = 3
      }
    }
    const root = { replaceChildren() {} }
    const page = {
      querySelector: (q) =>
        q === 'main'
          ? root
          : { dataset: { signal: 'wss://test.invalid', ticket: '/ticket' } },
    }
    runInNewContext(readFileSync('receiver.js', 'utf8'), {
      location: { hash: '#' + 'x'.repeat(43), pathname: '/o/' + randomUUID() },
      document: page,
      fetch: async () =>
        Response.json({
          ticket: String(++count).repeat(64) + '.' + 'f'.repeat(64),
        }),
      WebSocket: Socket,
      AbortSignal,
      Date: { now: () => now },
      addEventListener() {},
      removeEventListener() {},
      requestAnimationFrame() {},
      setInterval(fn, ms) {
        assert.equal(ms, 5000)
        timer = fn
      },
      clearTimeout() {},
      clearInterval() {},
      setTimeout(fn) {
        retry = fn
      },
    })
    await new Promise((resolve) => setImmediate(resolve))
    const first = sockets[0].socket
    first.onopen()
    await first.onmessage({ data: '{"type":"ready"}' })
    assert.equal(page.title, 'Chat WebRTC · Aguardando aplicativo')
    for (let i = 0; i < 168; i++) {
      now += 5000
      timer()
      await first.onmessage({ data: '{"type":"lease"}' })
    }
    assert.equal(sent.length, 167)
    assert.ok(sent.every((m) => m === '{"type":"heartbeat"}'))
    await retry()
    retry = null
    assert.equal(sockets[1].protocols[0], 'ss-v1')
    assert.notEqual(sockets[0].protocols[1], sockets[1].protocols[1])
    sockets[1].socket.onclose({ code })
    assert.equal(!!retry, code === 4001)
    assert.equal(
      page.title,
      code === 4001
        ? 'Chat WebRTC · Reconectando'
        : 'Chat WebRTC · Conexão encerrada',
    )
    if (retry) {
      await retry()
      assert.equal(count, 3)
    }
  }
})

test('widget por conta, renovação e revogação isolada', async (t) => {
  process.env.OVERLAY_STAGING_ISSUER = 'mock'
  const { api, B, db } = await setup(t)
  const path = '/links/by-slot/widget-' + randomUUID()
  const { id, active } = await (await api('PUT', path)).json()
  assert.equal(active, true)
  assert.equal((await (await api('PUT', path)).json()).id, id)
  assert.notEqual(
    (await (await api('PUT', '/links/by-slot/widget-' + randomUUID())).json())
      .id,
    id,
  )
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url)
    return url.endsWith('/revoke')
      ? new Response(null, { status: 204 })
      : Response.json({
          ticket: 'a'.repeat(64) + '.' + 'b'.repeat(64),
          expiresIn: 60,
        })
  })
  const publisher = '/api/v1/overlays/' + id + '/publisher'
  const credential = '/links/' + id + '/credential'
  assert.equal((await api('POST', publisher, B)).status, 403)
  assert.equal((await api('DELETE', credential, B)).status, 403)
  assert.equal((await api('POST', publisher)).status, 200)
  assert.equal((await api('POST', credential)).status, 200)
  assert.equal((await api('DELETE', credential)).status, 204)
  assert.equal((await api('POST', publisher)).status, 403)
  assert.deepEqual(
    calls,
    ['widget', 'revoke', 'revoke'].map(
      (a) => worker + '/rooms/' + id + '/' + a,
    ),
  )
  await db.query('DELETE FROM ss_overlay_pilots')
  assert.equal(
    (await db.query('SELECT id FROM ss_overlays WHERE nonce IS NOT NULL')).rows
      .length,
    0,
  )
})

test('faixa principal segregada entre dois pilotos autorizados', async (t) => {
  process.env.OVERLAY_STAGING_ISSUER = 'mock'
  const { api, db, login, id: chat } = await setup(t)
  const subject = randomUUID()
  const owner = accountId('https://test.invalid', subject)
  const other = await login('c', owner)
  await db.query('INSERT INTO neon_auth."user" VALUES ($1,false)', [subject])
  await db.query('INSERT INTO ss_overlay_pilots VALUES ($1,$2)', [
    owner,
    subject,
  ])
  const base = '/api/v1/overlays'
  const path = base + '/links/by-slot/ticker'
  const first = await api('PUT', path)
  assert.equal(first.status, 201)
  const { id } = await first.json()
  assert.notEqual(id, chat)
  assert.deepEqual(await (await api('PUT', path)).json(), {
    id,
    slot: 'ticker',
    active: true,
  })
  const second = await (await api('PUT', path, other)).json()
  assert.ok(second.id && second.id !== id)
  const credential = base + '/links/' + id + '/credential'
  const publisher = base + '/' + id + '/publisher'
  assert.equal((await api('POST', publisher, other)).status, 403)
  for (const method of ['POST', 'DELETE'])
    assert.equal((await api(method, credential, other)).status, 404)
  const actions = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    actions.push(url.split('/').pop())
    return url.endsWith('/revoke')
      ? new Response(null, { status: 204 })
      : Response.json({
          ticket: 'a'.repeat(64) + '.' + 'b'.repeat(64),
          expiresIn: 60,
        })
  })
  assert.equal((await api('POST', publisher)).status, 200)
  assert.equal((await api('DELETE', credential)).status, 204)
  assert.equal((await (await api('PUT', path)).json()).active, false)
  assert.equal((await api('POST', publisher)).status, 403)
  assert.equal((await api('POST', credential)).status, 200)
  assert.deepEqual(actions, ['widget', 'revoke'])
  await db.query('DELETE FROM ss_overlay_pilots WHERE account_id=$1', [owner])
  assert.equal(
    (
      await db.query('SELECT id FROM ss_overlay_revocations WHERE id=$1', [
        second.id,
      ])
    ).rows.length,
    1,
  )
  assert.equal((await api('POST', publisher)).status, 200)
})

test('revogação de sala HTML preserva o destino após excluir a fonte', async (t) => {
  const { db, api } = await setup(t)
  process.env.OVERLAY_HTML_ISSUER = 'html-only'
  const { id } = await (
    await api('PUT', '/links/by-slot/html-' + randomUUID())
  ).json()
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options.headers.Authorization])
    return url.endsWith('/revoke')
      ? new Response(null, { status: 204 })
      : Response.json({
          ticket: 'a'.repeat(64) + '.' + 'b'.repeat(64),
          expiresIn: 60,
        })
  })
  assert.equal(
    (await api('POST', '/api/v1/overlays/' + id + '/publisher')).status,
    200,
  )
  await db.query('DELETE FROM ss_overlays WHERE id=$1', [id])
  await sweep()
  assert.deepEqual(
    calls,
    ['widget', 'revoke'].map((action) => [
      'https://streamer-space-html-pilot.lucas02007.workers.dev/rooms/' +
        id +
        '/' +
        action,
      'Bearer html-only',
    ]),
  )
})

test('produção HTML sem tabelas de piloto, renovação e revogação', async (t) => {
  const { api, B, db } = await setup(t, true)
  const base = '/api/v1/overlays/'
  const path = base + 'links/by-slot/html-' + randomUUID()
  const first = await api('PUT', path)
  assert.equal(first.status, 201)
  const link = await first.json()
  assert.equal(link.active, true)
  assert.deepEqual(await (await api('PUT', path)).json(), link)
  assert.notEqual((await (await api('PUT', path, B)).json()).id, link.id)
  const publisher = base + link.id + '/publisher'
  const credential = base + 'links/' + link.id + '/credential'
  assert.equal((await api('POST', publisher, B)).status, 403)
  assert.equal((await api('DELETE', credential, B)).status, 404)
  assert.equal(
    (await api('POST', publisher, undefined, 'https://invalid.test')).status,
    403,
  )
  const actions = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.startsWith(worker + '/rooms/' + link.id + '/'))
    assert.equal(options.headers.Authorization, 'Bearer ' + 'd'.repeat(64))
    actions.push(url.split('/').at(-1))
    return url.endsWith('/revoke')
      ? new Response(null, { status: 204 })
      : Response.json({
          ticket: 'a'.repeat(64) + '.' + 'b'.repeat(64),
          expiresIn: 60,
        })
  })
  for (let i = 0; i < 2; i++)
    assert.equal((await api('POST', publisher)).status, 200)
  assert.equal((await api('DELETE', credential)).status, 204)
  assert.equal((await api('POST', publisher)).status, 403)
  assert.equal((await (await api('PUT', path)).json()).active, false)
  assert.equal((await api('POST', credential)).status, 200)
  assert.equal((await api('POST', publisher)).status, 200)
  assert.deepEqual(actions, ['widget', 'widget', 'revoke', 'widget'])
  await db.exec('DELETE FROM ss_device_sessions')
  assert.equal((await api('POST', publisher)).status, 401)
})

test('negociação HTML por capacidade, cota e rollback', async (t) => {
  const { A } = await setup(t)
  process.env.OVERLAY_HTML_ISSUER = 'test'
  process.env.OVERLAY_HTML_WS = 'yes'
  t.after(() => {
    delete process.env.OVERLAY_HTML_WS
    delete process.env.OVERLAY_HTML_ISSUER
  })
  const transport = 'ss-html-ws-v1'
  const path = live + '/api/v1/overlays/links/by-slot/html-' + randomUUID()
  const put = async () => {
    const result = await overlayApi(new Request(path, {
      method: 'PUT',
      headers: { authorization: 'Bearer ' + A, 'X-Overlay-Transport': transport },
    }))
    assert.ok(result.ok)
    return result.json()
  }
  let available = true
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/source')) return new Response(null, { status: 404 })
    calls++
    assert.ok(url.endsWith('/usage'))
    if (available === null) throw Error()
    return Response.json({ allowed: available, transport })
  })
  const active = await put()
  assert.equal(active.transport, transport)
  assert.equal(active.source, undefined)
  for (available of [false, null]) {
    const link = await put()
    assert.equal(link.id, active.id)
    assert.equal(link.transport, undefined)
  }
  process.env.OVERLAY_HTML_WS = 'no'
  assert.equal((await put()).transport, undefined)
  assert.equal(calls, 3)
})

test('produção entrega source antes do publicador e preserva o modo antigo', async (t) => {
  const { A, api } = await setup(t, true)
  delete process.env.CONTEXT
  process.env.OVERLAY_WORKER = 'production'
  process.env.OVERLAY_HTML_WS = 'yes'
  t.after(() => { delete process.env.OVERLAY_HTML_WS })
  const transport = 'ss-html-ws-v1'
  const source = 'x'.repeat(22)
  const base = '/api/v1/overlays/'
  const path = base + 'links/by-slot/html-' + randomUUID()
  const request = (method, route) => overlayApi(new Request(live + route, {
    method,
    headers: { authorization: 'Bearer ' + A, 'X-Overlay-Transport': transport },
  }))
  const actions = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.startsWith(worker + '/rooms/'))
    assert.equal(options.headers.Authorization, 'Bearer ' + 'd'.repeat(64))
    const action = url.split('/').at(-1)
    actions.push(action)
    if (action === 'usage') return Response.json({ allowed: true, transport })
    if (action === 'source') return Response.json({ source })
    return Response.json({ ticket: 'a'.repeat(64) + '.' + 'b'.repeat(64), expiresIn: 60 })
  })
  const link = await (await request('PUT', path)).json()
  assert.equal(link.source, source)
  assert.equal(link.transport, transport)
  assert.deepEqual(await (await request('PUT', path)).json(), link)
  assert.equal((await (await api('PUT', path)).json()).source, undefined)
  const publisher = base + link.id + '/publisher'
  assert.equal((await request('POST', publisher)).status, 200)
  process.env.OVERLAY_HTML_WS = 'no'
  assert.equal((await api('POST', publisher)).status, 200)
  assert.deepEqual(actions, ['usage', 'source', 'usage', 'source', 'relay', 'widget'])
})
