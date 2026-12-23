import WebSocket from 'ws'
import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { service } from './server.mjs'

test('chat P2P', async (t) => {
  const server = service(':memory:', 'a'.repeat(64), async (id) => ({ id }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const host = '127.0.0.1:' + server.address().port
  const signal = 'wss://signal.test/signal'
  const api = (method, id = 'A', path = '') =>
    fetch('http://' + host + '/links' + path, {
      method,
      headers: { Authorization: 'Bearer ' + id },
    })
  const recover = async () => (await api('PUT', 'A', '/by-slot/chat')).json()
  const { id, url } = await recover()
  const credential = '/' + id + '/credential'
  assert.equal((await recover()).url, url)
  const wrong = new WebSocket('ws://' + host + '/signal')
  await once(wrong, 'open')
  wrong.send(
    JSON.stringify({
      type: 'auth',
      role: 'publisher',
      overlayId: id,
      token: 'B',
    }),
  )
  assert.equal((await once(wrong, 'close'))[0], 4001)
  assert.deepEqual(await (await api('GET', 'B')).json(), [])
  assert.equal((await api('DELETE', 'B', credential)).status, 404)
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/lib/chromium/chromium',
    args: ['--disable-dev-shm-usage'],
  })
  t.after(() => browser.close())
  const ctx = await browser.newContext()
  ctx.setDefaultTimeout(9000)
  await ctx.routeWebSocket(signal, (client) => {
    const socket = new WebSocket('ws://' + host + '/signal', {
      origin: 'https://live.streamerspace.com.br',
    })
    client.onMessage((data) =>
      socket.readyState === 1
        ? socket.send(data)
        : socket.once('open', () => socket.send(data)),
    )
    socket.on('message', (data) => client.send(data.toString()))
    client.onClose(() => socket.close())
    socket.on('close', () => client.close())
  })
  await ctx.route('https://live.streamerspace.com.br/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body:
        '<main></main><script data-signal="' +
        signal +
        '">' +
        readFileSync('receiver.js', 'utf8') +
        '</script>',
    }),
  )
  const a = await ctx.newPage(),
    b = await ctx.newPage(),
    pub = await ctx.newPage()
  for (const page of [a, b, pub])
    page.on('pageerror', (e) => console.error(e.message))
  await a.goto(url)
  await b.goto(url)
  assert.equal(await a.innerText('main'), '')
  await pub.goto('https://live.streamerspace.com.br/test')
  await pub.addScriptTag({ path: 'publisher.js' })
  const start = () =>
    pub.evaluate(
      ([signal, id]) => {
        window.app = publish(signal, id, 'A')
        app.post('inicio')
      },
      [signal, id],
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
  await pub.evaluate(() => [...app.peers.values()][0].c.close())
  await pub.waitForFunction(
    () =>
      app.peers.size === 2 &&
      [...app.peers.values()].every((x) => x.c.readyState === 'open'),
  )
  await pub.evaluate(() => app.post('voltou'))
  await check('voltou')
  assert.equal((await api('DELETE', 'A', credential)).status, 204)
  await checkEmpty()
  await pub.waitForFunction(() => app.peers.size === 0)
  assert.deepEqual(await recover(), { id, slot: 'chat', url: null })
  const rotated = await (await api('POST', 'A', credential)).json()
  assert.equal(rotated.id, id)
  assert.notEqual(rotated.url, url)
  assert.deepEqual(await recover(), rotated)
  const old = new WebSocket('ws://' + host + '/signal', {
    origin: 'https://live.streamerspace.com.br',
  })
  await once(old, 'open')
  old.send(
    JSON.stringify({
      type: 'auth',
      role: 'receiver',
      overlayId: id,
      token: url.split('#')[1],
    }),
  )
  assert.equal((await once(old, 'close'))[0], 4001)
})

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('identidade por conta após reinício e troca de dispositivo', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ss-links-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  async function boot(device) {
    const server = service(
      join(dir, 'links.sqlite'),
      'b'.repeat(64),
      async (token) => ({ id: token.split('.')[0] }),
    )
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const base = 'http://127.0.0.1:' + server.address().port + '/links'
      const headers = { authorization: 'Bearer ' + device }
      const recover = async () =>
        (await fetch(base + '/by-slot/chat', { headers, method: 'PUT' })).json()
      const [a, b] = await Promise.all([recover(), recover()])
      assert.deepEqual(a, b)
      assert.deepEqual(await (await fetch(base, { headers })).json(), [
        { id: a.id, slot: 'chat', active: 1 },
      ])
      return a
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  }
  const original = await boot('A.desktop')
  assert.deepEqual(await boot('A.laptop'), original)
  assert.notEqual((await boot('B.desktop')).id, original.id)
})
