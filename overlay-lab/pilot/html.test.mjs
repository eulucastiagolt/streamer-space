import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { api, login } from './client.mjs'
import { chromium } from 'playwright-core'

test(
  'HTML por conta via API local, assinatura, entrega e revogação',
  { skip: process.env.HTML_PILOT !== 'yes', timeout: 60000 },
  async (t) => {
    const a = await login('0'),
      b = await login('1')
    const base = '/api/v1/overlays'
    const path = base + '/links/by-slot/html-' + crypto.randomUUID()
    const first = await api('PUT', path, a)
    assert.equal(first.status, 201)
    const { id } = JSON.parse(first.body)
    const credential = base + '/links/' + id + '/credential'
    t.after(async () => {
      if (JSON.parse((await api('PUT', path, a)).body).active)
        await api('DELETE', credential, a)
    })
    assert.equal(JSON.parse((await api('PUT', path, a)).body).id, id)
    const publisher = base + '/' + id + '/publisher'
    assert.equal((await api('POST', publisher, b)).status, 403)
    for (const method of ['POST', 'DELETE'])
      assert.equal((await api(method, credential, b)).status, 404)
    const host = 'streamer-space-html-pilot.lucas02007.workers.dev'
    const origin = 'https://live.streamerspace.com.br'
    const browser = await chromium.launch({
      executablePath: '/usr/lib/chromium/chromium',
    })
    t.after(() => browser.close())
    const ctx = await browser.newContext()
    ctx.setDefaultTimeout(12000)
    const pub = await ctx.newPage()
    await pub.route(origin + '/test', (r) =>
      r.fulfill({ contentType: 'text/html', body: '<main></main>' }),
    )
    await pub.goto(origin + '/test')
    await pub.addScriptTag({
      path: new URL('../publisher.js', import.meta.url).pathname,
    })
    const gif = readFileSync(
      new URL(
        '../../../../Bun/streamer-space-overlays/renderers/alert-library/confetti.gif',
        import.meta.url,
      ),
    )
    const chunks = [gif.subarray(0, 12000), gif.subarray(12000)].map((part) =>
      part.toString('base64'),
    )
    async function start() {
      const grant = await api('POST', publisher, a)
      assert.equal(grant.status, 200)
      await pub.evaluate(
        ([host, id, grant, chunks]) => {
          window.acks = 0
          window.startHtml = (c) => {
            const send = (m) => c.send(JSON.stringify(m))
            c.onmessage = ({ data }) => {
              const m = JSON.parse(data)
              if (
                m.type !== 'request' ||
                !m.path.startsWith('/playback?mode=screen')
              )
                return
              if (m.body.completed === 'played') {
                window.acks++
                return
              }
              chunks.forEach((data, i) =>
                send({
                  type: 'asset',
                  id: 'gif',
                  mime: 'image/gif',
                  data,
                  last: i === chunks.length - 1,
                }),
              )
              const response = JSON.stringify({
                type: 'response',
                id: m.id,
                status: 200,
                body: {
                  cursor: 'played',
                  output: {
                    alert: {
                      text: 'Entrega',
                      animation: 'pop',
                      media: 'gif',
                      mediaType: 'image/gif',
                      seconds: 2,
                      volume: 0,
                    },
                  },
                },
              })
              send({ type: 'part', text: response.slice(0, 36) })
              send({ type: 'part', text: response.slice(36), last: true })
            }
            send({ type: 'mount', route: 'screen/example' })
          }
          window.app = publish(
            'wss://' + host + '/rooms/' + id + '/signal',
            id,
            grant,
            'html',
            true,
          )
        },
        [host, id, JSON.parse(grant.body), chunks],
      )
      await pub.waitForFunction(() => !!app.source)
      return pub.evaluate(() => app.source)
    }
    const alias = await start()
    const pages = await Promise.all([ctx.newPage(), ctx.newPage()])
    await Promise.all(
      pages.map(async (page) => {
        let blocked = false
        page.on('console', (entry) => {
          if (entry.text().includes('Content Security Policy')) blocked = true
        })
        await page
          .goto('https://' + host + '/' + alias)
          .catch(() => assert.fail('Falha ao abrir o piloto'))
        const frame = page.frameLocator('iframe')
        await frame.getByText('Entrega').waitFor()
        await frame.locator('#alert-lottie svg').waitFor({ state: 'attached' })
        assert.ok(
          await frame
            .locator('#alert-media img')
            .evaluate((el) => el.naturalWidth > 0),
        )
        assert.equal(blocked, false)
      }),
    )
    await pub.waitForFunction(() => window.acks === 2)
    assert.equal((await api('POST', credential, a)).status, 200)
    for (const page of pages)
      await page.locator('iframe').waitFor({ state: 'detached' })
    assert.ok((await start()) !== alias)
    await pages[0].reload()
    await pages[0].waitForFunction(() =>
      document.title.includes('Acesso recusado'),
    )
    assert.equal((await api('DELETE', credential, a)).status, 204)
    assert.equal((await api('POST', publisher, a)).status, 403)
  },
)
