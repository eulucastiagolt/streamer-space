import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import test from 'node:test'

const dist =
  process.env.WIDGETS_DIST ||
  fileURLToPath(
    new URL('../../../../Bun/streamer-space-overlays/dist/', import.meta.url),
  )
const site = 'https://widgets.streamerspace.com.br'
const read = (name) => readFileSync(join(dist, name), 'utf8')
const pages = JSON.parse(read('catalog.json')).pages
test('Catálogo HTML e confirmação de reprodução', async (t) => {
  const browser = await chromium.launch({
    executablePath: '/usr/lib/chromium/chromium',
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(3500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 160))
  })
  await page.route('**/*', (r) => {
    const url = new URL(r.request().url())
    if (url.origin !== site) return r.abort()
    const headers = Object.fromEntries(
      read('_headers')
        .trim()
        .split('\n')
        .slice(1)
        .map((row) =>
          row
            .trim()
            .split(/: (.*)/)
            .slice(0, 2),
        ),
    )
    return r.fulfill({
      path: join(dist, url.pathname === '/' ? 'index.html' : url.pathname),
      headers,
    })
  })
  await page.goto(site)
  for (const key of Object.keys(pages)) {
    const route = key.replace(':id', 'example')
    await page.evaluate(async (route) => {
      window.stopFrame?.()
      const { mountNative } = await import('/native.js')
      window.sent = []
      window.channel = {
        readyState: 'open',
        send: (m) => sent.push(JSON.parse(m)),
        close: () => sent.push({ type: 'close' }),
      }
      window.feed = (msg) => channel.onmessage({ data: JSON.stringify(msg) })
      window.stopFrame = mountNative(
        document.querySelector('canvas'),
        channel,
        () => {},
      )
      feed({ type: 'mount', route })
    }, route)
    await page.waitForFunction(() => sent.some((m) => m.type === 'ready'))
    const sent = await page.evaluate(() => window.sent)
    if (!sent.some((m) => m.type === 'subscribe'))
      errors.push('sem assinatura ' + key)
    if (
      ['alerts', 'gift-alerts', 'screen/:id'].includes(key) &&
      !sent.some((m) => m.type === 'request')
    )
      errors.push('sem fila ' + key)
    if (key === 'principal') {
      const layers = JSON.parse(read('catalog.json')).layers
      const scene = page.frameLocator('iframe')
      for (const kind of layers) {
        await page.evaluate(
          (kind) =>
            feed({
              type: 'event',
              id: window.sent.find((m) => m.type === 'subscribe').id,
              name: 'message',
              data: {
                id: 'principal',
                width: 1280,
                height: 720,
                layers: [
                  {
                    kind,
                    x: 0,
                    y: 0,
                    width: 600,
                    height: 350,
                    text: 'Teste',
                    size: 24,
                    widgetSettings: { message: 'Teste' },
                    giftList: { items: [] },
                  },
                ],
              },
            }),
          kind,
        )
        const selector =
          '#canvas > [data-content*=' +
          JSON.stringify(JSON.stringify(kind)) +
          ']'
        await scene
          .locator(selector)
          .waitFor({ state: 'attached', timeout: 1500 })
          .catch(() => assert.fail(kind + ' ' + errors.join(' | ')))
      }
      t.diagnostic(layers.length + ' camadas')
    }
    if (key === 'screen/:id') {
      const gif = readFileSync(join(dist, 'alert-library/confetti.gif'))
      await page.evaluate(
        (chunks) =>
          chunks.forEach((data, i) =>
            feed({
              type: 'asset',
              id: 'confetti',
              mime: 'image/gif',
              data,
              last: i === chunks.length - 1,
            }),
          ),
        [gif.subarray(0, 12000), gif.subarray(12000)].map((chunk) =>
          chunk.toString('base64'),
        ),
      )
      await page.waitForFunction(() =>
        window.sent.some((m) => m.type === 'stored'),
      )
      await page.evaluate(() =>
        feed({
          type: 'response',
          id: sent.find((m) => m.type === 'request').id,
          status: 200,
          body: {
            cursor: 'done',
            output: {
              alert: {
                text: 'Teste',
                seconds: 1,
                volume: 0,
                media: 'confetti',
                mediaType: 'image/gif',
                animation: 'pop',
              },
            },
          },
        }),
      )
      await page.frameLocator('iframe').getByText('Teste').waitFor()
      const frame = page.frameLocator('iframe')
      assert.ok(
        await frame
          .locator('#alert-media img')
          .evaluate((img) => img.naturalWidth > 0),
      )
      await frame.locator('#alert-lottie svg').waitFor({ state: 'attached' })
      await page.waitForFunction(() =>
        sent.some((m) => m.body?.completed === 'done'),
      )
    }
    if (errors.length) {
      t.diagnostic(key + ' ' + errors.join(' | '))
      errors.length = 0
      t.assert.fail(key)
    }
  }
  t.diagnostic(Object.keys(pages).length + ' rotas')
})
