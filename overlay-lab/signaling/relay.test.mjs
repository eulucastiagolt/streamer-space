import test from 'node:test'
import assert from 'node:assert/strict'
import { relay, envelopes, transport } from './relay.mjs'
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
const item = (peer, id) => ({
  type: 'data',
  peer,
  data: JSON.stringify({ type: 'event', id }),
})
const batch = (...items) => JSON.stringify({ type: 'batch', items })
function socket(peerId, sourceOwner) {
  const state = {
    peerId,
    sourceOwner,
    relay: true,
    role: sourceOwner ? 'receiver' : 'publisher',
    expires: Date.now() + 60000,
    since: Date.now(),
    count: 0,
    frames: 0,
    bytes: 0,
  }
  return {
    readyState: 1,
    messages: [],
    send(data) {
      this.messages.push(JSON.parse(data))
    },
    close(code) {
      this.code = code
    },
    serializeAttachment() {},
    deserializeAttachment: () => state,
  }
}
test('isolamento, ordem e validação atômica', () => {
  const pub = socket('pub'),
    a = socket('a', 'pub'),
    b = socket('b', 'pub'),
    old = socket('old', 'previous')
  const send = (data) =>
    relay(pub, pub.deserializeAttachment(), data, [a, b, old])
  send(batch(item('a', 1), item('b', 2), item('a', 3), item('old', 4)))
  assert.deepEqual(
    a.messages.map((m) => m.id),
    [1, 3],
  )
  assert.deepEqual(
    b.messages.map((m) => m.id),
    [2],
  )
  assert.deepEqual(old.messages, [])
  send(batch(item('b', 5), { type: 'open', peer: 'a' }))
  assert.equal(pub.code, 4002)
  assert.equal(b.messages.length, 1)
  const forward = (data) =>
    relay(a, a.deserializeAttachment(), JSON.stringify(data), [pub, b])
  forward({ type: 'subscribe', peer: 'b' })
  assert.equal(pub.messages[0].peer, 'a')
  forward({ type: 'close', peer: 'b' })
  assert.equal(a.code, 4002)
  assert.equal(b.code, undefined)
})
test('limites de bytes e quantidade', () => {
  const items = Array.from({ length: 64 }, (_, i) => item('a', i))
  assert.equal(envelopes(batch(...items)).length, 64)
  for (const data of [
    batch(),
    batch(...items, item('a', 65)),
    JSON.stringify(item('a', 'á'.repeat(131072))),
    JSON.stringify(item('a'.repeat(65), 1)),
  ])
    assert.throws(() => envelopes(data))
})
test('catálogo no receptor WebSocket com sinalização simulada', async (t) => {
  const browser = await chromium.launch({
    executablePath: '/usr/lib/chromium/chromium',
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const root = new URL(
    '../../../../Bun/streamer-space-overlays/dist/',
    import.meta.url,
  )
  const site = 'https://widgets.streamerspace.com.br'
  const alias = 'a'.repeat(22)
  const pages = JSON.parse(readFileSync(new URL('catalog.json', root))).pages
  const id = crypto.randomUUID()
  let route
  await page.route('**/*', (r) => {
    const url = new URL(r.request().url())
    if (url.pathname === '/rooms/exchange')
      return r.fulfill({
        headers: {
          'Access-Control-Allow-Origin': site,
          'Access-Control-Allow-Headers': 'Authorization',
        },
        json: { transport, id, ticket: 'a'.repeat(64) + '.' + 'b'.repeat(64) },
      })
    if (url.origin !== site) return r.abort()
    return r.fulfill({
      path: new URL(
        url.pathname === '/' + alias ? 'index.html' : url.pathname.slice(1),
        root,
      ).pathname,
    })
  })
  const seen = new Set()
  await page.routeWebSocket('**/signal', (ws) => {
    const key = route
    ws.onMessage((data) => {
      const [msg] = envelopes(data, 'reader')
      if (JSON.parse(msg.data).type === 'subscribe') seen.add(key)
    })
    ws.send(JSON.stringify({ type: 'mount', route: key }))
  })
  for (const key of Object.keys(pages)) {
    route = key.replace(':id', 'example')
    await page.goto(site + '/' + alias)
    await page.waitForFunction(
      () => document.title === 'Overlay HTML · Conectado',
      null,
      { timeout: 4000 },
    )
  }
  assert.equal(seen.size, Object.keys(pages).length)
  t.diagnostic(seen.size + ' rotas')
})
