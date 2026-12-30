import test from 'node:test'
import { noRoute } from './no-route.mjs'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'

import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { login, api as call } from './client.mjs'
import { setTimeout as wait } from 'node:timers/promises'
const renew = process.env.PILOT_RENEW === 'yes'
const liveOrigin = 'https://live.streamerspace.com.br'
test(
  'Desktop 1.160.0 e duas fontes via TLS local',
  { timeout: renew ? 960000 : 90000 },
  async (t) => {
    const lab = resolve('..')
    const token = await login('0')
    const api = (url, method, jwt = token) => {
      assert.ok(url.startsWith(liveOrigin + '/'))
      return call(method, url.slice(liveOrigin.length), jwt)
    }
    const link = await api(liveOrigin + '/links/by-slot/chat-principal', 'PUT')
    const { id } = JSON.parse(link.body)
    const credential = liveOrigin + '/links/' + id + '/credential'
    const rotated = await api(credential, 'POST')
    assert.equal(rotated.status, 200)
    const { url } = JSON.parse(rotated.body)
    assert.ok(url?.startsWith(liveOrigin + '/o/' + id + '#'))
    const home = mkdtempSync(resolve(tmpdir(), 'pilot-'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const db = resolve(home, '.pki/nssdb')
    mkdirSync(db, { recursive: true })
    execFileSync('certutil', ['-N', '-d', 'sql:' + db, '--empty-password'])
    execFileSync('certutil', [
      '-A',
      '-d',
      'sql:' + db,
      '-n',
      'pilot',
      '-t',
      'C,,',
      '-i',
      '.env.pilot/ca.pem',
    ])
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM || '/usr/lib/chromium/chromium',
      env: { HOME: home, PATH: process.env.PATH },
      args: [
        '--host-resolver-rules=MAP live.streamerspace.com.br 127.0.0.1',
        '--no-proxy-server',
      ],
    })
    t.after(() => browser.close())
    const context = await browser.newContext()
    let receivers = 0
    context.on('request', (r) => {
      if (r.url().endsWith('/receiver')) receivers++
    })
    const pages = await Promise.all([context.newPage(), context.newPage()])
    const check = (text) =>
      Promise.all(
        pages.map((p) =>
          p.waitForFunction((text) => {
            const value = document.querySelector('main').textContent
            return text ? value.endsWith(text) : !value
          }, text),
        ),
      )
    let stream
    const send = (type, data) =>
      stream.write(
        'event: ' + type + '\ndata: ' + JSON.stringify(data) + '\n\n',
      )
    const post = (sequence) =>
      send('chat.message', {
        sessionId: 'demo',
        sequence,
        data: { username: 'Ana', comment: 'teste ' + sequence },
      })
    const server = createServer((req, res) => {
      stream = res
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      send('snapshot', { recentChat: [] })
      post(0)
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
      server.closeAllConnections()
      server.close()
    })
    let grants = 0,
      renewed = false
    async function start() {
      const child = spawn(
        process.execPath,
        [resolve(process.env.DESKTOP, 'scripts/p2p-chat/pilot.mjs')],
        {
          env: {
            PATH: process.env.PATH,
            HOME: home,
            OVERLAY_LAB: lab,
            CHROMIUM: process.env.CHROMIUM || '/usr/lib/chromium/chromium',
            STREAMER_SPACE_PILOT_HEADLESS: 'yes',
          },
        },
      )
      const exited = once(child, 'exit')
      child.stdin.write(
        JSON.stringify({
          events:
            'http://127.0.0.1:' +
            server.address().port +
            '/overlay/test/events?view=chat',
        }) + '\n',
      )
      const bridge = (async () => {
        for await (const line of createInterface({ input: child.stdout })) {
          const request = JSON.parse(line)
          assert.equal(request.body, undefined)
          const ticket =
            request.url === liveOrigin + '/api/v1/overlays/' + id + '/publisher'
          if (ticket) {
            grants++
            if (request.renew) renewed = true
          }
          const response = await api(
            request.url,
            request.method,
            ticket && grants === 1 ? 'expired' : token,
          )
          child.stdin.write(
            JSON.stringify({ status: response.status, body: response.body }) +
              '\n',
          )
        }
      })()
      t.after(() => {
        if (!child.stdin.writableEnded) child.stdin.end()
      })
      await Promise.race([
        check('teste 0'),
        bridge.then(() => assert.fail('Publicador encerrado antes da conexão')),
      ])
      return async (logout = true) => {
        if (logout) child.stdin.end()
        await bridge
        assert.equal((await exited)[0], 0)
      }
    }
    try {
      for (const page of pages)
        await page
          .goto(url)
          .catch((e) =>
            assert.fail(
              e.message.match(/net::ERR_[A-Z_]+/)?.[0] ||
                'Falha ao carregar receptor TLS',
            ),
          )
      const stop = await start()
      assert.ok(renewed)
      for (let i = 1; i <= 500; i++) post(i)
      await check('teste 500')
      for (const page of pages)
        assert.equal(await page.title(), 'Chat WebRTC · Conectado')
      for (const page of pages)
        assert.equal(await page.locator('main div').count(), 60)
      send('chat.message.deleted', {
        sessionId: 'demo',
        data: { deletedSequence: 500 },
      })
      await check('teste 499')
      await noRoute(browser, url)
      await check('teste 499')
      if (renew) {
        const started = Date.now()
        const before = [grants, receivers]
        await wait(855000)
        assert.ok(grants > before[0] && receivers >= before[1] + 2)
        post(501)
        await check('teste 501')
        t.diagnostic(
          'Sessão renovada e mensagem recebida após ' +
            Math.round((Date.now() - started) / 1000) +
            ' s',
        )
      }
      await stop()
      await check('')
      const end = await start()
      assert.equal((await api(credential, 'POST')).status, 200)
      await check('')
      await end(false)
      t.diagnostic('Pedidos do publicador incluindo 401: ' + grants)
    } finally {
      t.diagnostic('Pedidos de receptor ' + receivers)
    }
  },
)
