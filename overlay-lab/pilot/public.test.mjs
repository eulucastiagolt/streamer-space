import { mount, transmit, transmitTicker } from './visual.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { api, login } from './client.mjs'
import { convite } from './convite.mjs'
const live = 'https://live.streamerspace.com.br'
const pageUrl = live + '/teste-chat/'
for (const visual of [false, true, 'ticker'])
  test(
    visual === 'ticker'
      ? 'Faixa HTML nativa, atualização e revogação'
      : visual
        ? 'Overlay transparente, atualização e revogação'
        : 'Convite em duas fontes e bloqueio de reutilização',
    { timeout: 65000 },
    async (t) => {
      const token = await login('1')
      const { id } = JSON.parse(
        (await api('PUT', '/links/by-slot/chat-principal', token)).body,
      )
      const path = '/links/' + id + '/credential'
      const { url } = JSON.parse((await api('POST', path, token)).body)
      t.after(async () =>
        assert.equal((await api('DELETE', path, token)).status, 204),
      )
      const browser = await chromium.launch({
        executablePath: '/usr/lib/chromium/chromium',
      })
      t.after(() => browser.close())
      const pub = await browser.newPage()
      await pub.route(live + '/test', (r) =>
        r.fulfill({ contentType: 'text/html', body: '<main></main>' }),
      )
      await pub.goto(live + '/test')
      await pub.addScriptTag({ path: '../publisher.js' })
      const grant = await api(
        'POST',
        '/api/v1/overlays/' + id + '/publisher',
        token,
      )
      assert.equal(grant.status, 200)
      await pub.evaluate(
        ([id, g, visual]) => {
          window.app = publish(
            'wss://streamer-space-signaling.lucas02007.workers.dev/rooms/' +
              id +
              '/signal',
            id,
            g,
            visual,
          )
        },
        [id, JSON.parse(grant.body), visual],
      )
      if (visual) {
        const source = await browser.newPage()
        if (visual === 'ticker')
          await source.route(
            'http://127.0.0.1:38741/overlay/test/ticker',
            (r) =>
              r.fulfill({
                contentType: 'text/html',
                body: `<div id="canvas"><div data-content='{"kind":"ticker","widgetSettings":{"message":"Teste","size":"32","secret":"omit"}}'></div></div>`,
              }),
          )
        await source.route('http://127.0.0.1:38741/local-overlay-v1', (r) =>
          r.fulfill({
            contentType: 'text/html',
            body: `<body style="margin:0"><script>
        addEventListener('message',e=>{
          if(e.data.credential!=='x'.repeat(43)) return
          document.body.innerHTML='<iframe style="border:none" ${visual === 'ticker' ? 'src="/overlay/test/ticker"' : 'srcdoc="<body style=background:red>"'}></iframe>'
        })
        parent.postMessage({type:'ss-local-v1',state:'ready'},'https://live.streamerspace.com.br')
      </script>`,
          }),
        )
        const ticker = await mount(
          source,
          live + '/local/' + crypto.randomUUID() + '#' + 'x'.repeat(43),
        )
        const page = await browser.newPage()
        page.setDefaultTimeout(10000)
        if (process.env.PUBLIC_TEST !== 'yes')
          await page.route(live + '/**', (r) => {
            const file = new URL(r.request().url()).pathname
            const csp = readFileSync('../../dist/_headers', 'utf8')
              .split('/teste-overlay/*')[1]
              .split('Content-Security-Policy: ')[1]
              .split('\n')[0]
            return r.fulfill({
              path:
                '../../dist' + file + (file.endsWith('/') ? 'index.html' : ''),
              headers: { 'Content-Security-Policy': csp },
            })
          })
        await page
          .goto(live + '/teste-overlay/#' + (await convite(url)))
          .catch(() => assert.fail('Fonte inacessível'))
        const signal = new AbortController()
        if (visual === 'ticker') {
          assert.ok(ticker)
          const running = transmitTicker(ticker, pub, signal.signal)
          try {
            const strip = page.locator('#ticker')
            await strip.waitFor()
            assert.equal(await page.locator('canvas').count(), 0)
            for (const width of [500, 1599, 1280]) {
              await page.setViewportSize({ width, height: 760 })
              assert.deepEqual(await strip.boundingBox(), {
                x: 0,
                y: 0,
                width,
                height: 80,
              })
              assert.equal(
                await strip.evaluate((el) => getComputedStyle(el).fontSize),
                '32px',
              )
              await page.waitForFunction(() =>
                document.getAnimations().some((a) => a.playState === 'running'),
              )
            }
            await ticker.evaluate(
              () =>
                (document.querySelector('[data-content]').dataset.content =
                  JSON.stringify({
                    kind: 'ticker',
                    widgetSettings: {
                      message: '<b>Atualizada</b>',
                      direction: 'fixed',
                    },
                  })),
            )
            await strip.getByText('<b>Atualizada</b>').waitFor()
            assert.equal(await strip.locator('b').count(), 0)
            assert.equal((await api('DELETE', path, token)).status, 204)
            await strip.waitFor({ state: 'detached' })
          } finally {
            signal.abort()
            await running
          }
          return
        }
        const running = transmit(source, pub, signal.signal)
        const pixel = async (rgba) =>
          page.waitForFunction((expected) => {
            const ctx = document.querySelector('canvas').getContext('2d')
            return (
              ctx.getImageData(600, 400, 1, 1).data[3] === 0 &&
              ctx.getImageData(10, 10, 1, 1).data.join(',') === expected
            )
          }, rgba)
        try {
          await pixel('255,0,0,255')
          await source
            .frames()[2]
            .evaluate(() => (document.body.style.background = 'blue'))
          await pixel('0,0,255,255')
          assert.equal((await api('DELETE', path, token)).status, 204)
          await pixel('0,0,0,0')
        } finally {
          signal.abort()
          await running
        }
        return
      }
      const open = async (code) => {
        const page = await browser.newPage()
        page.setDefaultTimeout(16000)
        if (process.env.PUBLIC_TEST !== 'yes')
          await page.route(pageUrl + '**', (r) => {
            const file = r.request().url().slice(pageUrl.length) || 'index.html'
            const csp = readFileSync('../../dist/_headers', 'utf8')
              .split('/teste-chat/*')[1]
              .split('Content-Security-Policy: ')[1]
              .split('\n')[0]
            return r.fulfill({
              path: '../../dist/teste-chat/' + file,
              headers: { 'Content-Security-Policy': csp },
            })
          })
        const res = await page.goto(pageUrl)
        assert.ok(
          res
            .headers()
            ['content-security-policy']?.includes(
              'wss://streamer-space-signaling',
            ),
        )
        await page.locator('#invite').fill(code)
        await page.locator('button').click()
        return page
      }
      const code = await convite(url)
      const first = await open(code)
      await first.getByText('Conectado', { exact: true }).waitFor()
      const replay = await open(code)
      await replay.getByText(/Sessão encerrada/).waitFor()
      const second = await open(await convite(url))
      await second.getByText('Conectado', { exact: true }).waitFor()
      await pub.evaluate(() => {
        for (let i = 1; i <= 500; i++) app.post('teste ' + i)
      })
      for (const p of [first, second]) {
        await p.getByText('Teste: teste 500', { exact: true }).waitFor()
        assert.equal(await p.locator('main div').count(), 60)
      }
      await pub.evaluate(() => app.deleteLast())
      for (const p of [first, second])
        await p
          .getByText('Teste: teste 500', { exact: true })
          .waitFor({ state: 'detached' })
      assert.equal((await api('DELETE', path, token)).status, 204)
      for (const p of [first, second])
        await p.locator('main div').first().waitFor({ state: 'detached' })
    },
  )
