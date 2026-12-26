import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'

const live = 'https://live.streamerspace.com.br'
const assets = new URL('../../public/', import.meta.url)

export async function mount(page, link) {
  const match =
    /^https:\/\/live\.streamerspace\.com\.br\/(local|o)\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})#([\w-]{43})$/.exec(
      link,
    )
  if (!match) throw Error('Copie o link HTTPS /local/ ou /o/ do aplicativo.')
  const type = match[1]
  await page
    .context()
    .grantPermissions(['local-network-access'], { origin: live })
  const path = type === 'local' ? 'local-overlay' : 'local-chat'
  const csp = readFileSync(new URL('_headers', assets), 'utf8')
    .split('/' + type + '/*')[1]
    .split('Content-Security-Policy: ')[1]
    .split('\n')[0]
  await page.route(live + '/**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/' + type + '/' + match[2])
      return route.fulfill({
        path: fileURLToPath(new URL(path + '/index.html', assets)),
        headers: {
          'Content-Security-Policy': csp,
          'Referrer-Policy': 'no-referrer',
        },
      })
    if (
      url.pathname.startsWith('/' + path + '/') &&
      /^\/[a-z-]+\/[a-z-]+\.(css|js|mjs)$/.test(url.pathname)
    )
      return route.fulfill({
        path: fileURLToPath(new URL(url.pathname.slice(1), assets)),
      })
    return route.abort()
  })
  await page.setViewportSize({ width: 1280, height: 720 })
  const chat =
    type === 'o' &&
    page
      .waitForResponse('http://127.0.0.1:38741/api/local-overlay/chat', {
        timeout: 15000,
      })
      .catch(() => null)
  await page.goto(link).catch(() => {
    throw Error('Falha ao abrir a fonte local.')
  })
  if (chat && !(await chat)?.ok())
    throw Error('Chat local indisponível. Confira a conta e o link.')
  if (type === 'local')
    await page
      .frameLocator('iframe')
      .locator('iframe:visible')
      .waitFor({ timeout: 15000 })
      .catch(() => {
        throw Error('A fonte não abriu no app. Verifique o link e a conta.')
      })
}

export async function transmit(source, publisher, signal) {
  const original = source.url()
  let last,
    next = 0
  while (!signal.aborted) {
    const count = await publisher.evaluate(() => app.peers.size)
    if (count) {
      if (source.url() !== original) throw Error('A fonte mudou de endereço.')
      const image = await source.screenshot({
        omitBackground: true,
        timeout: 5000,
      })
      if (source.url() !== original) throw Error('A fonte mudou de endereço.')
      if (Date.now() >= next || !last?.equals(image)) {
        await publisher.evaluate(
          (bytes) => app.frame(bytes),
          new Uint8Array(image),
        )
        next = Date.now() + 1000
        last = image
      }
    }
    await wait(count ? 80 : 300)
  }
}
