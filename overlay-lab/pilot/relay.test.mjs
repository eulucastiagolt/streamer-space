import WebSocket from 'ws'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { login, api } from './client.mjs'

const transport = 'ss-html-ws-v1'
const host = 'https://streamer-space-html-pilot.lucas02007.workers.dev'
const long = process.env.HTML_ENDURANCE === 'yes'
const root = '/api/v1/overlays/'
const options = {
  ca: readFileSync('.env.pilot/ca.pem'),
  family: 4,
  lookup: (_, opts, cb) => cb(null, '127.0.0.1', 4),
}
test(
  'WebSocket HTML',
  { skip: process.env.HTML_WS !== 'yes', timeout: 1000000 },
  async (t) => {
    let a = await login('0')
    const b = await login('1')
    const slot = root + 'links/by-slot/html-' + crypto.randomUUID()
    const call = async (method, path, user = a) =>
      api(method, path, user, null, transport)
    const first = await call('PUT', slot)
    assert.equal(first.status, 201)
    const { id, transport: chosen } = JSON.parse(first.body)
    assert.equal(chosen, transport)
    const credential = root + 'links/' + id + '/credential'
    t.after(() => api('DELETE', credential, a))
    const pub = root + id + '/publisher'
    assert.equal((await call('POST', pub, b)).status, 403)
    assert.equal(
      JSON.parse((await api('PUT', slot, a)).body).transport,
      undefined,
    )
    const browser = await chromium.launch({
      executablePath: '/usr/lib/chromium/chromium',
      args: ['--autoplay-policy=no-user-gesture-required'],
    })
    t.after(() => browser.close())
    const pages = await Promise.all([browser.newPage(), browser.newPage()])
    const url = 'wss://live.streamerspace.com.br' + root + id + '/ws'
    const connect = (ticket) =>
      new WebSocket(url, {
        ...options,
        headers: { authorization: 'Bearer ' + ticket },
      })
    let alias = JSON.parse(first.body).source,
      socket,
      version = 0,
      incoming = 0,
      outgoing = 0
    assert.equal(first.headers['cache-control'], 'no-store')
    assert.ok(/^[\w-]{22}$/.test(alias))
    const other = JSON.parse((await call('PUT', slot, b)).body)
    assert.ok(other.id && other.id !== id)
    t.after(() => api('DELETE', root + 'links/' + other.id + '/credential', b))
    assert.ok(other.source && other.source !== alias)
    const lookup = async () => JSON.parse((await call('PUT', slot)).body)
    assert.ok((await lookup()).source === alias)
    const peers = new Map()
    const batch = (items) => {
      outgoing++
      socket.send(JSON.stringify({ type: 'batch', items }))
    }
    const item = (peer, data) => ({
      peer,
      type: 'data',
      data: JSON.stringify(data),
    })
    const scene = (peer, id) =>
      item(peer, {
        type: 'event',
        id,
        name: 'message',
        data: {
          id: 'example',
          width: 1280,
          height: 720,
          layers: [
            {
              kind: 'text',
              text: 'Versão ' + version,
              x: 0,
              y: 0,
              width: 350,
              height: 80,
              size: 32,
              color: 'white',
            },
          ],
        },
      })
    const acks = new Set()
    const files = new Map()
    const start = async (media = false) => {
      const grant = await call('POST', pub)
      assert.equal(grant.status, 200)
      const { ticket, expiresIn } = JSON.parse(grant.body)
      assert.equal(expiresIn, 60)
      peers.clear()
      const ws = (socket = connect(ticket))
      t.after(() => ws.terminate())
      const [msg] = await once(ws, 'message')
      const ready = JSON.parse(msg)
      assert.equal(ready.type, 'ready')
      assert.match(ready.source, /^[\w-]{22}$/)
      if (alias) assert.ok(alias === ready.source)
      alias = ready.source
      ws.on('message', (raw) => {
        incoming++
        const { type, peer, data } = JSON.parse(raw)
        if (type === 'open')
          batch([
            item(peer, {
              type: 'mount',
              route: media ? 'screen/example' : 'custom/example',
            }),
          ])
        if (type === 'closed') peers.delete(peer)
        if (type !== 'data') return
        const m = JSON.parse(data)
        if (
          media &&
          m.type === 'request' &&
          m.path.startsWith('/playback?mode=screen')
        ) {
          if (m.body.completed === 'played') return acks.add(peer)
          const gif = readFileSync(
            new URL(
              '../../../../Bun/streamer-space-overlays/renderers/alert-library/confetti.gif',
              import.meta.url,
            ),
          )
          const wav = Buffer.from(
            '52494646641f000057415645666d74201000000001000100401f0000803e00000200100064617461401f0000',
            'hex',
          )
          const samples = Buffer.alloc(8000)
          for (let i = 0; i < 4000; i++)
            samples.writeInt16LE(Math.round(300 * Math.sin(i * 0.3)), i * 2)
          files.set(peer, { id: m.id, stored: new Set() })
          const items = []
          for (const [id, mime, bytes] of [
            ['gif', 'image/gif', gif],
            ['tone', 'audio/wav', Buffer.concat([wav, samples])],
          ]) {
            for (let i = 0; i < bytes.length; i += 12000)
              items.push(
                item(peer, {
                  type: 'asset',
                  id,
                  mime,
                  data: bytes.subarray(i, i + 12000).toString('base64'),
                  last: i + 12000 >= bytes.length,
                }),
              )
          }
          batch(items)
        }
        if (media && m.type === 'stored') {
          const f = files.get(peer)
          f.stored.add(m.id)
          if (f.stored.size === 2) {
            const response = JSON.stringify({
              type: 'response',
              id: f.id,
              status: 200,
              body: {
                cursor: 'played',
                output: {
                  alert: {
                    text: 'Entrega',
                    animation: 'pop',
                    media: 'gif',
                    mediaType: 'image/gif',
                    seconds: 3,
                    sound: 'tone',
                    volume: 1,
                  },
                },
              },
            })
            batch([
              item(peer, { type: 'part', text: response.slice(0, 36) }),
              item(peer, {
                type: 'part',
                text: response.slice(36),
                last: true,
              }),
            ])
          }
        }
        if (m.type === 'subscribe' && m.path.includes('/layout-events')) {
          peers.set(peer, m.id)
          batch([scene(peer, m.id)])
        }
      })
      const pong = once(ws, 'pong')
      ws.ping()
      await pong
      const replay = connect(ticket)
      await once(replay, 'error')
    }
    const verify = () =>
      Promise.all(
        pages.map((p) =>
          p
            .frameLocator('iframe')
            .getByText('Versão ' + version, { exact: true })
            .waitFor({ timeout: 18000 }),
        ),
      )
    await Promise.all(
      pages.map(async (p) => {
        const waiting = p.waitForResponse(
          (r) => r.url() === host + '/rooms/exchange' && r.status() === 503,
        )
        await p.goto(host + '/' + alias).catch(() => assert.fail('navigation'))
        await waiting
      }),
    )
    await start()
    const begin = Date.now()
    await verify()
    console.log('duas fontes')
    const close = once(socket, 'close')
    if (long) {
      while (Date.now() - begin < 885000) {
        await wait(5000)
        version++
        batch(Array.from(peers, ([peer, id]) => scene(peer, id)))
        await verify()
        if (version % 30 === 0) console.log({ version, incoming, outgoing })
      }
      assert.equal((await close)[0], 4001)
      a = await login('0')
    } else socket.terminate()
    await close
    assert.ok((await lookup()).source === alias)
    version++
    await start()
    await verify()
    console.log({
      version,
      incoming,
      outgoing,
      seconds: (Date.now() - begin) / 1000,
    })
    const rotated = once(socket, 'close')
    assert.equal((await call('POST', credential)).status, 200)
    assert.equal((await rotated)[0], 4003)
    const old = alias
    alias = (await lookup()).source
    assert.ok(alias && alias !== old)
    await start(true)
    assert.ok(alias !== old)
    await Promise.all(
      pages.map(async (p) => {
        await p.addInitScript(() => {
          const play = HTMLMediaElement.prototype.play
          HTMLMediaElement.prototype.play = function (...args) {
            if (this instanceof HTMLAudioElement)
              this.addEventListener('ended', () => (window.played = true))
            return play.apply(this, args)
          }
        })
        await p.goto(host + '/' + alias).catch(() => assert.fail('navigation'))
        const frame = p.frameLocator('iframe')
        await frame.getByText('Entrega').waitFor({ timeout: 12000 })
        await frame.locator('#alert-media img').evaluate((el) => el.decode())
        await p
          .frames()[1]
          .waitForFunction(() => window.played, null, { timeout: 5500 })
      }),
    )
    for (let i = 0; i < 60 && acks.size < 2; i++) await wait(100)
    assert.equal(acks.size, 2)
    const replaced = once(socket, 'close')
    await start()
    assert.equal((await replaced)[0], 4009)
    await verify()
    const revoked = once(socket, 'close')
    assert.equal((await call('DELETE', credential)).status, 204)
    assert.equal((await revoked)[0], 4003)
    const inactive = await lookup()
    assert.equal(inactive.active, false)
    assert.ok(!('source' in inactive))
    assert.equal((await call('POST', pub)).status, 403)
  },
)
