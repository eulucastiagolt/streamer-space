import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import test from 'node:test'
import https from 'node:https'
import { transmit } from '../pilot/visual.mjs'

const pilot = process.env.HTML_PILOT === 'yes'
const host = pilot
  ? 'streamer-space-html-pilot.lucas02007.workers.dev'
  : 'live.streamerspace.com.br'
const origin = 'https://live.streamerspace.com.br'
const widgets = pilot
  ? 'https://' + host
  : 'https://widgets.streamerspace.com.br'
const id = crypto.randomUUID()
const base = '/rooms/' + id + '/'
const local = !pilot && process.env.PUBLIC_TEST !== 'yes'
const key = local
  ? 'only-local-simulation'
  : pilot
    ? readFileSync(new URL('../pilot/.env.pilot/html-issuer', import.meta.url), 'utf8').trim()
    : JSON.parse(readFileSync(process.env.HOME + '/.config/streamer-space-signaling/production.json', 'utf8')).ISSUER_KEY
const admin = (action) =>
  new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: local ? '127.0.0.1' : pilot ? host : 'streamer-space-signaling.lucas02007.workers.dev',
        port: local ? 18845 : 443,
        path: base + action,
        method: 'POST',
        rejectUnauthorized: !local,
        headers: { authorization: 'Bearer ' + key },
      },
      (res) => {
        let body = ''
        res.on('data', (chunk) => (body += chunk))
        res.on('end', () => resolve({ status: res.statusCode, body }))
      },
    )
    req.on('error', reject)
    req.end()
  })
const path = (file) => fileURLToPath(new URL(file, import.meta.url))
const widgetsDist =
  process.env.WIDGETS_DIST ||
  path('../../../../Bun/streamer-space-overlays/dist/')
const endurance =
  process.env.TICKER_ENDURANCE === 'yes' || process.env.HTML_ENDURANCE === 'yes'
for (const mode of pilot || process.env.WIDGETS_DIST
  ? ['html', 'ticker', true]
  : ['ticker', true])
  test(
    mode === 'html'
      ? 'Cena HTML nativa'
      : mode === 'ticker'
        ? 'Faixa HTML em dois tamanhos pelo ID privado'
        : 'Mesmo link em dois receptores, recarga, transparência e revogação',
    { timeout: endurance && mode !== true ? 900000 : 65000 },
    async (t) => {
      const browser = await chromium.launch({
        executablePath: '/usr/lib/chromium/chromium',
        args: local
          ? ['--host-resolver-rules=MAP ' + host + ' 127.0.0.1:18845']
          : [],
      })
      let running
      const stop = new AbortController()
      t.after(async () => {
        stop.abort()
        try {
          await running
        } finally {
          await browser.close()
        }
      })
      const ctx = await browser.newContext({ ignoreHTTPSErrors: local })
      ctx.setDefaultTimeout(8000)
      if (local) {
        await ctx.grantPermissions(['local-network-access'], { origin })
        await ctx.grantPermissions(['local-network-access'], {
          origin: widgets,
        })
      }
      if (local || process.env.WIDGETS_DIST) {
        await ctx.route(widgets + '/**', (r) => {
          const file = new URL(r.request().url()).pathname
          const csp = readFileSync(join(widgetsDist, '_headers'), 'utf8')
            .split('Content-Security-Policy: ')[1]
            .split('\n')[0]
          return r.fulfill({
            path: join(
              widgetsDist,
              /^\/[A-Za-z0-9_-]{22}$/.test(file) ? 'index.html' : file,
            ),
            headers: {
              'Content-Security-Policy': csp,
              'Access-Control-Allow-Origin': '*',
            },
          })
        })
      }
      const pub = await ctx.newPage()
      await pub.route(origin + '/test', (r) =>
        r.fulfill({ contentType: 'text/html', body: '<main></main>' }),
      )
      await pub.goto(origin + '/test')
      await pub.addScriptTag({ path: path('../publisher.js') })
      const start = async () => {
        const response = await admin(mode !== true ? 'widget' : 'publisher')
        assert.equal(response.status, 200)
        t.after(() => admin('revoke'))
        await pub.evaluate(
          ([url, id, grant, mode]) => {
            window.startHtml = (c) => {
              const send = (data) => c.send(JSON.stringify(data))
              c.onmessage = ({ data }) => {
                const m = JSON.parse(data)
                if (
                  m.type === 'subscribe' &&
                  m.path.includes('/layout-events')
                ) {
                  send({
                    type: 'asset',
                    id: 'picture',
                    mime: 'image/png',
                    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ7sAAAAASUVORK5CYII=',
                    last: true,
                  })
                  c.scene = (text) =>
                    send({
                      type: 'event',
                      id: m.id,
                      name: 'message',
                      data: {
                        id: 'example',
                        width: 1280,
                        height: 720,
                        layers: [
                          {
                            kind: 'text',
                            text,
                            x: 0,
                            y: 0,
                            width: 350,
                            height: 80,
                            size: 32,
                            color: 'white',
                          },
                          {
                            kind: 'image',
                            widgetSettings: { asset: 'picture' },
                            x: 0,
                            y: 100,
                            width: 50,
                            height: 50,
                          },
                        ],
                      },
                    })
                  c.scene(window.latest || 'Inicial')
                }
              }
              send({ type: 'mount', route: 'custom/example' })
            }
            window.app = publish(url, id, grant, mode, true)
            if (mode === 'ticker')
              app.ticker(JSON.stringify({ message: 'Faixa HTML', size: '32' }))
          },
          [
            'wss://' + host + base + 'signal',
            id,
            JSON.parse(response.body),
            mode,
          ],
        )
        await pub.waitForFunction(() => !!app.source)
        return pub.evaluate(() => app.source)
      }
      const alias = await start()
      assert.ok(/^[A-Za-z0-9_-]{22}$/.test(alias))
      const link = widgets + '/' + alias
      if (mode === 'html') {
        const pages = []
        for (const width of [500, 1599]) {
          const page = await ctx.newPage()
          page.on('pageerror', (e) => t.diagnostic(e.name))
          await page.setViewportSize({ width, height: 760 })
          await page
            .goto(link)
            .catch(() => assert.fail('Falha ao abrir a fonte HTML'))
          const scene = page.frameLocator('iframe')
          await scene.getByText('Inicial').waitFor()
          assert.equal(
            (await scene.locator('#canvas').boundingBox()).width,
            1280,
          )
          assert.equal(
            await scene
              .locator('.composition-image')
              .evaluate((el) => el.naturalWidth),
            1,
          )
          pages.push(page)
        }
        const update = async (text) => {
          await pub.evaluate((text) => {
            window.latest = text
            for (const { c } of app.peers.values()) c.scene(text)
          }, text)
          for (const page of pages)
            await page.frameLocator('iframe').getByText(text).waitFor()
        }
        await update('Atualizada')
        if (endurance)
          for (let i = 0; i < 169; i++) {
            await pub.waitForTimeout(5000)
            await update('Cena ' + i)
          }
        await pub.evaluate(() => app.close())
        for (const page of pages)
          await page.locator('iframe').waitFor({ state: 'detached' })
        assert.ok((await start()) === alias)
        for (const page of pages)
          await page
            .frameLocator('iframe')
            .getByText(endurance ? 'Cena 168' : 'Atualizada')
            .waitFor()
        assert.equal((await admin('revoke')).status, 204)
        for (const page of pages)
          await page.locator('iframe').waitFor({ state: 'detached' })
        await pages[0].reload()
        await pages[0].waitForFunction(() =>
          document.title.includes('Acesso recusado'),
        )
        return
      }
      if (mode === 'ticker') {
        const pages = []
        for (const width of [500, 1599]) {
          const page = await ctx.newPage()
          pages.push(page)
          await page.setViewportSize({ width, height: 760 })
          await page.goto(link).catch(() => assert.fail('Fonte indisponível'))
          await page.locator('#ticker').waitFor()
          assert.equal(await page.locator('canvas').count(), 0)
          assert.deepEqual(await page.locator('#ticker').boundingBox(), {
            x: 0,
            y: 0,
            width,
            height: 80,
          })
          assert.equal(
            await page
              .locator('#ticker')
              .evaluate((el) => getComputedStyle(el).fontSize),
            '32px',
          )
        }
        await pub.evaluate(() =>
          app.ticker(
            JSON.stringify({ message: 'Atualizada', direction: 'fixed' }),
          ),
        )
        for (const page of pages) await page.getByText('Atualizada').waitFor()
        await pub.waitForTimeout(16000)
        for (const page of pages)
          assert.ok(await page.getByText('Atualizada').isVisible())
        if (endurance) {
          const startTime = performance.now()
          const sessions = await Promise.all(
            pages.map((page) => ctx.newCDPSession(page)),
          )
          const taskTime = async (session) =>
            (await session.send('Performance.getMetrics')).metrics.find(
              (metric) => metric.name === 'TaskDuration',
            ).value
          for (const session of sessions)
            await session.send('Performance.enable')
          const baseline = await Promise.all(sessions.map(taskTime))
          const cpu = process.cpuUsage()
          for (let i = 0; i < 168; i++) {
            await pub.waitForTimeout(5000)
            for (const page of pages)
              assert.ok(
                await page.getByText('Atualizada').isVisible(),
                String(i) +
                  ' ' +
                  (await page.title()) +
                  ' pares ' +
                  (await pub.evaluate(() => app.peers.size)),
              )
          }
          const used = process.cpuUsage(cpu)
          for (const [index, session] of sessions.entries()) {
            const seconds = (await taskTime(session)) - baseline[index]
            t.diagnostic(
              'Tempo de tarefas da fonte ' +
                (index + 1) +
                ' em segundos ' +
                seconds.toFixed(2),
            )
          }
          t.diagnostic(
            'Duração em segundos ' +
              Math.floor((performance.now() - startTime) / 1000),
          )
          t.diagnostic(
            'CPU do executor Node em ms ' +
              Math.round((used.user + used.system) / 1000),
          )
        }
        let lost = false
        await pages[0].route(
          'https://' + host + '/rooms/exchange',
          (route) => {
            lost = true
            return route.abort('internetdisconnected')
          },
          { times: 1 },
        )
        await pages[0].reload()
        await pages[0].getByText('Atualizada').waitFor()
        assert.ok(lost)
        await pub.evaluate(() => app.close())
        for (const page of pages)
          await page.locator('#ticker').waitFor({ state: 'detached' })
        await pages[0].reload()
        await pages[0].waitForFunction(() =>
          document.title.includes('Reconectando'),
        )
        assert.ok((await start()) === alias)
        for (const page of pages) await page.locator('#ticker').waitFor()
        const pending = await admin('widget')
        assert.equal(pending.status, 200)
        assert.equal((await admin('revoke')).status, 204)
        const accepted = await pub.evaluate(
          ([url, ticket]) =>
            new Promise((resolve) => {
              const socket = new WebSocket(url, ['ss-v1', ticket])
              socket.onopen = () => {
                socket.close()
                resolve(true)
              }
              socket.onerror = () => resolve(false)
            }),
          ['wss://' + host + base + 'signal', JSON.parse(pending.body).ticket],
        )
        assert.equal(accepted, false)
        for (const page of pages)
          await page.locator('#ticker').waitFor({ state: 'detached' })
        assert.ok((await start()) !== alias)
        await pages[0].reload()
        await pages[0].waitForFunction(() =>
          document.title.includes('Acesso recusado'),
        )
        return
      }
      const source = await browser.newPage()
      await source.setContent(
        '<style>body{margin:0}div{background:red;height:80px;animation:slide 2s linear infinite}@keyframes slide{to{transform:translateX(-50%)}}</style><div>Chegou agora? Siga e participe do chat!</div>',
      )
      running = transmit(source, pub, stop.signal)
      const pixel = (page, alpha) =>
        page.waitForFunction((a) => {
          const c = document.querySelector('canvas').getContext('2d')
          return (
            c.getImageData(5, 5, 1, 1).data[3] === a &&
            c.getImageData(5, 400, 1, 1).data[3] === 0
          )
        }, alpha)
      const open = async () => {
        const page = await ctx.newPage()
        await page.addInitScript(() => {
          window.framesReceived = 0
          const draw = CanvasRenderingContext2D.prototype.drawImage
          CanvasRenderingContext2D.prototype.drawImage = function (...args) {
            framesReceived++
            return draw.apply(this, args)
          }
        })
        await page.goto(link).catch(() => assert.fail('Falha ao abrir a fonte'))
        await pixel(page, 255)
        return page
      }
      const a = await open(),
        b = await open()
      const before = await b.evaluate(() => framesReceived)
      await b.waitForTimeout(3000)
      t.diagnostic(
        (((await b.evaluate(() => framesReceived)) - before) / 3).toFixed(1) +
          ' fps no segundo receptor',
      )
      await a.reload().catch(() => assert.fail('Falha ao recarregar'))
      await pixel(a, 255)
      assert.equal((await admin('revoke')).status, 204)
      await Promise.all([pixel(a, 0), pixel(b, 0)])
      await a.reload().catch(() => assert.fail('Falha ao conferir revogação'))
      await a.waitForFunction(() => document.title.includes('Acesso recusado'))
    },
  )
