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
  const frame = page.frames().find((f) => {
    const url = new URL(f.url())
    return (
      url.origin === 'http://127.0.0.1:38741' &&
      /^\/overlay\/[^/]+\/ticker\/?$/.test(url.pathname)
    )
  })
  if (frame) {
    await frame
      .locator('#canvas > [data-content]')
      .first()
      .waitFor({ state: 'attached', timeout: 10000 })
      .catch(() => {
        throw Error('Faixa de texto indisponível.')
      })
    return frame
  }
}

export async function transmitTicker(frame, publisher, signal) {
  let previous
  while (!signal.aborted) {
    const data = await frame.evaluate(() => {
      const element = document.querySelector('#canvas > [data-content]')
      if (!element) return JSON.stringify({ message: '' })
      const layer = JSON.parse(element.dataset.content)
      if (layer.kind !== 'ticker') throw Error()
      const settings = {}
      for (const [key, value] of Object.entries(layer.widgetSettings ?? {})) {
        if (
          /^(message(?:[2-9]|1[0-9]|20)?|accent|color|background|fill|radius|font|size|bold|italic|badge|badgeColor|shadow|direction|separator|gap|speed)$/.test(
            key,
          ) &&
          ['string', 'number', 'boolean'].includes(typeof value)
        )
          settings[key] = String(value)
      }
      return JSON.stringify(settings)
    })
    if (Buffer.byteLength(data) > 60000) throw Error('Faixa muito longa.')
    if (data !== previous) {
      await publisher.evaluate((data) => app.ticker(data), data)
      previous = data
    }
    await wait(250)
  }
}

export async function transmit(source, publisher, signal) {
  const original = source.url()
  const session = await source.context().newCDPSession(source)
  let latest, failure, last
  const capture = ({ data, sessionId }) => {
    latest = data
    session.send('Page.screencastFrameAck', { sessionId }).catch((error) => {
      failure = error
    })
  }
  session.on('Page.screencastFrame', capture)
  try {
    await session.send('Emulation.setDefaultBackgroundColorOverride', {
      color: { r: 0, g: 0, b: 0, a: 0 },
    })
    await session.send('Page.startScreencast', {
      format: 'png',
      everyNthFrame: 1,
    })
    let next = 0
    while (!signal.aborted) {
      if (failure || source.isClosed() || source.url() !== original)
        throw Error('A fonte foi encerrada ou mudou de endereço.')
      const start = performance.now()
      if (latest && (latest !== last || start >= next)) {
        last = latest
        await publisher.evaluate((data) => {
          if (!app.peers.size) return
          const raw = atob(data)
          const bytes = new Uint8Array(raw.length)
          for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
          app.frame(bytes)
        }, last)
        next = start + 1000
      }
      await wait(Math.max(0, 1000 / 30 - (performance.now() - start)))
    }
  } finally {
    session.off('Page.screencastFrame', capture)
    await session.detach().catch(() => {})
  }
}
