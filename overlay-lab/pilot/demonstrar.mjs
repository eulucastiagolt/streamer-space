import { chromium } from 'playwright-core'
import { api, login } from './client.mjs'
import { convite, copy, pasted } from './convite.mjs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

import { mount, transmit, transmitTicker } from './visual.mjs'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'

async function pilotReady() {
  try {
    const response = await fetch('http://127.0.0.1:14321/conta/desktop/', {
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok || !(await response.text()).includes('Vincular desktop de teste'))
      throw Error('A porta 14321 não respondeu com a página do piloto.')
    return true
  } catch (error) {
    if (['ECONNREFUSED', 'ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE'].includes(error.cause?.code)) return false
    throw error
  }
}

if (!(await pilotReady())) {
  console.log('Iniciando os serviços locais do piloto…')
  try {
    execFileSync('docker', ['compose', 'start'], {
      cwd: import.meta.dirname,
      stdio: 'inherit',
    })
  } catch {
    console.error('Confira se o Docker está aberto e execute docker compose start na pasta do piloto.')
    process.exit(1)
  }
  for (let i = 0; i < 30 && !(await pilotReady()); i++) await wait(500)
  if (!(await pilotReady())) {
    console.error('Piloto indisponível na porta 14321. Confira docker compose ps.')
    process.exit(1)
  }
}

const reusable = process.argv.includes('--fonte')
const visual = reusable || process.argv.includes('--overlay')
const input = createInterface({ input: process.stdin, terminal: false })
if (visual) {
  console.log(
    'Copie o link HTTPS da overlay no aplicativo e pressione Enter aqui, sem colar o link.',
  )
  await once(input, 'line')
}
const origin = 'https://live.streamerspace.com.br'
const sourceLink = visual ? pasted() : null
const token = await login('1')
const link = await api('PUT', '/links/by-slot/chat-principal', token)
if (![200, 201].includes(link.status))
  throw Error('Conta Piloto B indisponível.')
const { id } = JSON.parse(link.body)
const path = '/links/' + id + '/credential'
let rotatedHere = false
const browser = await chromium.launch({
  executablePath: '/usr/lib/chromium/chromium',
})
try {
  const source = visual && (await browser.newPage({ serviceWorkers: 'block' }))
  const ticker = visual && (await mount(source, sourceLink))
  if (ticker) console.log('Faixa de texto em HTML nativo.')
  const rotated = await api('POST', path, token)
  if (rotated.status !== 200) throw Error('Não foi possível iniciar o teste.')
  rotatedHere = true
  const { url } = JSON.parse(rotated.body)
  const page = await browser.newPage()
  await page.route(origin + '/test', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<main></main>' }),
  )
  await page.goto(origin + '/test')
  await page.addScriptTag({
    path: fileURLToPath(new URL('../publisher.js', import.meta.url)),
  })
  const grant = await api(
    'POST',
    '/api/v1/overlays/' + id + '/publisher',
    token,
  )
  if (grant.status !== 200) throw Error('Publicador indisponível.')
  await page.evaluate(
    ([id, g, visual, reusable]) => {
      window.app = publish(
        'wss://streamer-space-signaling.lucas02007.workers.dev/rooms/' +
          id +
          '/signal',
        id,
        g,
        visual,
        reusable,
      )
      if (visual) return
      let i = 0
      setInterval(() => app.post('Mensagem de teste ' + ++i), 2000)
    },
    [id, JSON.parse(grant.body), ticker ? 'ticker' : visual, reusable],
  )
  const controller = new AbortController()
  const running =
    visual &&
    (ticker
      ? transmitTicker(ticker, page, controller.signal)
      : transmit(source, page, controller.signal)
    ).catch(() => {
      console.error('Falha ao transmitir a overlay.')
      input.close()
    })
  const stop = () => input.close()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const timer = setTimeout(stop, 14 * 60 * 1000)
  try {
    console.log(
      reusable
        ? 'Use o mesmo link no OBS e no LIVE Studio. Enter copia novamente. Digite sair para encerrar. Limite de 14 minutos.'
        : visual
          ? 'Use uma fonte de navegador 1280 × 720. Enter gera outro link. Digite sair para encerrar. Limite de 14 minutos.'
          : 'Abra https://live.streamerspace.com.br/teste-chat/ no Windows.\nEnter gera outro convite. Digite sair para encerrar. O teste termina em 14 minutos.',
    )
    const issue = async () => {
      if (reusable) {
        await page.waitForFunction(() => !!app.source, null, { timeout: 10000 })
        const key = await page.evaluate(() => app.source)
        if (!/^[A-Za-z0-9_-]{22}$/.test(key)) throw Error('Fonte inválida.')
        return copy('https://widgets.streamerspace.com.br/' + key)
      }
      const code = await convite(url)
      copy(visual ? origin + '/teste-overlay/#' + code : code)
    }
    await issue()
    for await (const line of input) {
      if (line.trim() === 'sair') break
      if (!line.trim()) await issue()
    }
  } finally {
    controller.abort()
    await running
    clearTimeout(timer)
    input.close()
  }
} finally {
  await browser.close()
  if (rotatedHere) {
    const result = await api('DELETE', path, token)
    if (result.status !== 204)
      throw Error('Confira a fila de revogação do piloto.')
    console.log('Teste encerrado e sala revogada.')
  }
}
