import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { api, login } from './client.mjs'
import { convite } from './convite.mjs'
const live = 'https://live.streamerspace.com.br'
const pageUrl = live + '/teste-chat/'
test(
  'Convite em duas fontes e bloqueio de reutilização',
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
      ([id, g]) => {
        window.app = publish(
          'wss://streamer-space-signaling.lucas02007.workers.dev/rooms/' +
            id +
            '/signal',
          id,
          g,
        )
      },
      [id, JSON.parse(grant.body)],
    )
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
