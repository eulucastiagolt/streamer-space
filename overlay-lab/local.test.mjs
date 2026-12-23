import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

test('chat local, duas fontes, exclusão e reconexão', async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/lib/chromium/chromium',
  })
  t.after(() => browser.close())
  const ctx = await browser.newContext()
  ctx.setDefaultTimeout(8000)
  const live = 'https://live.streamerspace.com.br'
  const local = 'http://127.0.0.1:38741'
  const id = crypto.randomUUID()
  const secret = 'a'.repeat(43)
  const headers = {
    'content-security-policy': readFileSync('../public/_headers', 'utf8')
      .split('Content-Security-Policy: ')[1].split('\n')[0]
      .trim(),
  }
  const errors = []
  let ready = false
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === local && url.pathname === '/overlay-ready.html')
      return route.fulfill({
        contentType: 'text/html',
        body: ready
          ? "<script>parent.postMessage('streamer-space:ready','*')</script>"
          : '',
      })
    if (url.origin === live && url.pathname === '/o/' + id)
      return route.fulfill({ path: '../public/local-chat/index.html', headers })
    if (url.origin === live && url.pathname.startsWith('/local-chat/'))
      return route.fulfill({ path: '../public' + url.pathname })
    errors.push(url.pathname)
    return route.abort()
  })
  await ctx.addInitScript(() => {
    window.calls = []
    window.fetch = async (url, opts) => {
      calls.push([url, opts.headers.Authorization, opts.credentials])
      if (window.denied) return new Response(null, { status: 403 })
      return new Response(
        new ReadableStream({
          start(c) {
            window.finish = () => c.close()
            window.push = (packet) =>
              c.enqueue(new TextEncoder().encode(JSON.stringify(packet) + '\n'))
          },
        }),
      )
    }
  })
  const pages = await Promise.all([ctx.newPage(), ctx.newPage()])
  await Promise.all(
    pages.map(async (page) => {
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(live + '/o/' + id + '#' + secret)
      assert.equal(await page.innerText('main'), '')
    }),
  )
  ready = true
  await Promise.all(
    pages.map(async (page) => {
      await page.waitForFunction(() => window.push)
      assert.deepEqual(await page.evaluate(() => calls), [
        [
          local + '/api/local-overlay/chat',
          'Bearer ' + id + '.' + secret,
          'omit',
        ],
      ])
      await page.evaluate(() => {
        const message = (n) => ({
          id: String(n),
          author: 'Ana',
          text: '<b>' + n + '</b>',
          timestamp: Date.now(),
        })
        push({ type: 'snapshot', messages: [message(0)] })
        for (let n = 1; n <= 500; n++)
          push({ type: 'chat.message', message: message(n) })
        push({ type: 'chat.message', message: message(500) })
        push({ type: 'chat.message.deleted', id: '500' })
      })
      await page.waitForFunction(() =>
        document.querySelector('main').textContent.endsWith('<b>499</b>'),
      )
      assert.equal(await page.locator('main div').count(), 59)
      assert.equal(await page.locator('b').count(), 0)
      await page.evaluate(() => finish())
      await page.waitForFunction(() => calls.length === 2)
      assert.equal(await page.innerText('main'), '')
      await page.evaluate(() => {
        window.denied = true
        finish()
      })
      await page.waitForFunction(() => calls.length === 3)
      await page.waitForTimeout(3000)
      assert.equal(await page.evaluate(() => calls.length), 3)
    }),
  )
  assert.deepEqual(errors, [])
})
