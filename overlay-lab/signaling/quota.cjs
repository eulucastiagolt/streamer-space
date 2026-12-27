const { Miniflare } = require('miniflare')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const key = crypto.randomUUID()
const host = 'https://pilot.invalid'
const mf = new Miniflare(
  require('miniflare').convertV4MiniflareOptions({
    workers: [
      {
        name: 'pilot',
        compatibilityDate: '2026-10-01',
        modules: ['worker.mjs', 'relay.mjs'].map((path) => ({
          type: 'ESModule',
          path,
          contents: readFileSync(path, 'utf8'),
        })),
        durableObjects: { ROOM: { className: 'Room', useSQLite: true } },
        bindings: { ISSUER_KEY: key, HTML_WS: 'yes', WIDGETS_ORIGIN: host },
      },
    ],
  }),
)
const id = crypto.randomUUID()
const call = (action) =>
  mf.dispatchFetch(host + '/rooms/' + id + '/' + action, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + key },
  })
const sockets = []
async function connect() {
  const res = await call('relay')
  assert.equal(res.status, 200)
  const { ticket } = await res.json()
  const r = await mf.dispatchFetch(host + '/api/v1/overlays/' + id + '/ws', {
    headers: { Upgrade: 'websocket', authorization: 'Bearer ' + ticket },
  })
  assert.equal(r.status, 101)
  const ws = r.webSocket
  sockets.push(ws)
  const ready = new Promise((resolve) =>
    ws.addEventListener('message', (e) => resolve(JSON.parse(e.data)), {
      once: true,
    }),
  )
  ws.accept()
  return { ws, source: (await ready).source }
}
async function run() {
  const direct = await call('source')
  assert.equal(direct.headers.get('cache-control'), 'no-store')
  const alias = (await direct.json()).source
  for (let i = 0; i < 25; i++)
    assert.ok((await (await call('source')).json()).source === alias)
  assert.equal((await (await call('usage')).json()).sessions, 0)
  let { ws, source } = await connect()
  assert.ok(source === alias)
  for (let i = 0; i < 17; i++) {
    const g = await mf.dispatchFetch(host + '/rooms/exchange', {
      method: 'POST',
      headers: { Origin: host, authorization: 'Bearer ' + source },
    })
    if (i === 16) {
      assert.equal(g.status, 429)
      break
    }
    const { ticket } = await g.json()
    const r = await mf.dispatchFetch(host + '/rooms/' + id + '/signal', {
      headers: {
        Origin: host,
        Upgrade: 'websocket',
        'Sec-WebSocket-Protocol': 'ss-v1, ' + ticket,
      },
    })
    assert.equal(r.status, 101)
    sockets.push(r.webSocket)
    r.webSocket.accept()
  }
  const closed = new Promise((resolve) =>
    ws.addEventListener('close', (e) => resolve(e.code)),
  )
  ws.send('{"type":"open"}')
  assert.equal(await closed, 4002)
  for (let i = 17; i < 70; i++) {
    const c = await connect()
    c.ws.close()
  }
  assert.equal((await call('relay')).status, 429)
  const usage = await (await call('usage')).json()
  assert.equal(usage.sessions, 70)
  assert.equal(usage.allowed, false)
  console.log(usage)
}
run().finally(() => mf.dispose())
