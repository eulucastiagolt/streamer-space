import { PGlite } from '@electric-sql/pglite'
import { neonConfig } from '@neondatabase/serverless'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { issueDesktopToken, signingKey } from '../src/lib/desktop-jwt.ts'
import { live, overlayApi } from '../src/lib/overlay-api.ts'

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('?raw')) return next(url, context)
    return {
      shortCircuit: true,
      format: 'module',
      source:
        'export default ' + JSON.stringify(readFileSync(new URL(url), 'utf8')),
    }
  },
})
const { GET } = await import('../src/pages/p2p/[id].ts')

test('HTTPS, sessão desktop e PostgreSQL local', async (t) => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(
    'CREATE TABLE streamer_accounts(id text PRIMARY KEY); CREATE TABLE ss_device_sessions(id uuid PRIMARY KEY,account_id text,expires_at timestamptz,last_seen_at timestamptz)',
  )
  const migration = readFileSync('../db/migrations/037-overlays.sql', 'utf8')
  await db.exec(migration)
  await db.exec(migration)
  Object.assign(process.env, {
    OVERLAY_KEY: 'f'.repeat(64),
    STREAMER_DEVICE_JWT_SECRET: 'e'.repeat(64),
    STREAMER_ACCOUNTS_DATABASE_URL: 'postgres://test:test@db.invalid/db',
    OVERLAY_HTTPS: 'true',
  })
  neonConfig.fetchFunction = async (_, options) => {
    const { query, params } = JSON.parse(options.body)
    const result = await db.query(query, params, { rowMode: 'array' })
    return Response.json({
      ...result,
      rows: result.rows.map((row) =>
        row.map((v) =>
          v === null
            ? null
            : typeof v === 'object'
              ? JSON.stringify(v)
              : String(v),
        ),
      ),
    })
  }
  async function login(letter) {
    const account = letter.repeat(64),
      sid = randomUUID()
    await db.query(
      'INSERT INTO streamer_accounts VALUES($1) ON CONFLICT DO NOTHING',
      [account],
    )
    await db.query(
      "INSERT INTO ss_device_sessions VALUES($1,$2,now()+interval '1 hour')",
      [sid, account],
    )
    return issueDesktopToken(account, signingKey(), sid)
  }
  const A = await login('a'),
    B = await login('b')
  const api = (method, token = A, path = '') =>
    overlayApi(
      new Request(live + '/links' + path, {
        method,
        headers: { authorization: 'Bearer ' + token },
      }),
    )
  assert.equal((await api('GET', 'invalid')).status, 401)
  const recover = async (token = A) => {
    const result = await api('PUT', token, '/by-slot/chat-principal')
    assert.ok(result.ok, String(result.status))
    return result.json()
  }
  const { id, url } = await recover()
  assert.equal(new URL(url).pathname, "/p2p/" + id)
  const credential = '/' + id + '/credential'
  assert.equal((await recover(await login('a'))).url, url)
  assert.deepEqual(await (await api('GET', B)).json(), [])
  assert.equal((await api('DELETE', B, credential)).status, 404)
  const signal = live + '/api/v1/overlays/signal'
  function post(token, role) {
    const body = JSON.stringify({ role, overlayId: id, frames: [] })
    return overlayApi(
      new Request(signal, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + token,
          origin: live,
          'content-type': 'application/json',
          'content-length': String(body.length),
        },
        body,
      }),
    )
  }
  assert.equal((await post(B, 'publisher')).status, 403)
  assert.equal((await post('x'.repeat(43), 'receiver')).status, 403)
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/lib/chromium/chromium',
    args: ['--disable-dev-shm-usage'],
  })
  t.after(() => browser.close())
  const ctx = await browser.newContext()
  ctx.setDefaultTimeout(24000)
  const errors = []
  await ctx.route(live + '/**', async (route) => {
    const req = route.request()
    if (req.url() === live + '/test')
      return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    const target = new URL(req.url())
    const response =
      req.method() === 'GET'
        ? GET({ url: target, params: { id } })
        : await overlayApi(
            new Request(req.url(), {
              method: 'POST',
              body: req.postData(),
              headers: await req.allHeaders(),
            }),
          )

    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: await response.text(),
    })
  })
  const a = await ctx.newPage(),
    b = await ctx.newPage(),
    pub = await ctx.newPage()
  for (const page of [a, b, pub])
    page.on('pageerror', (e) => errors.push(e.message))
  await a.goto(url)
  await b.goto(url)
  assert.equal(await a.innerText('main'), '')
  await pub.goto(live + '/test')
  await pub.addScriptTag({
    type: 'module',
    content:
      readFileSync('http-signal.js', 'utf8') +
      '\n' +
      readFileSync('publisher.js', 'utf8'),
  })
  const start = () =>
    pub.evaluate(
      ([signal, id, token]) => {
        window.app = publish(signal, id, token)
        app.post('inicio')
      },
      [signal, id, A],
    )
  const check = async (text) =>
    Promise.all(
      [a, b].map((page) =>
        page.waitForFunction(
          (text) => document.querySelector('main').textContent.endsWith(text),
          text,
        ),
      ),
    )
  await start()
  await check('inicio')
  console.log(
    await pub.evaluate(async () => {
      const stats = await [...app.peers.values()][0].p.getStats()
      const pair = stats.get(
        [...stats.values()].find((x) => x.selectedCandidatePairId)
          .selectedCandidatePairId,
      )
      return [
        stats.get(pair.localCandidateId).candidateType,
        stats.get(pair.remoteCandidateId).candidateType,
      ]
    }),
  )
  await pub.evaluate(() => {
    for (let i = 0; i < 500; i++) app.post('linha' + i)
  })
  await check('linha499')
  assert.equal(await a.locator('main div').count(), 60)
  await pub.evaluate(() => {
    app.post('faltou', true)
    app.post('<b>fim</b>')
  })
  await check('<b>fim</b>')
  assert.equal(await a.locator('b').count(), 0)
  await a.reload()
  await check('<b>fim</b>')
  await pub.evaluate(() => app.close())
  await checkEmpty()
  async function checkEmpty() {
    for (const page of [a, b])
      await page.waitForFunction(
        () => !document.querySelector('main').textContent,
      )
  }
  await start()
  await check('inicio')
  await pub.evaluate(() =>
    [...app.peers.values()].find((x) => x.c.readyState === 'open').c.close(),
  )
  await pub.waitForFunction(
    () =>
      app.peers.size === 2 &&
      [...app.peers.values()].every((x) => x.c.readyState === 'open'),
    null,
    { timeout: 45000 },
  )
  await pub.evaluate(() => app.post('voltou'))
  await check('voltou')
  assert.equal((await api('DELETE', A, credential)).status, 204)
  await checkEmpty()
  await pub.waitForFunction(() => app.peers.size === 0)
  assert.deepEqual(await recover(), { id, slot: 'chat-principal', url: null })
  const rotated = await (await api('POST', A, credential)).json()
  assert.equal(rotated.id, id)
  assert.notEqual(rotated.url, url)
  assert.equal((await post(url.split('#')[1], 'receiver')).status, 403)
  assert.deepEqual(errors, [])
  await db.exec('DELETE FROM ss_device_sessions')
  assert.equal((await api('GET')).status, 401)
})
