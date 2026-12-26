import { chromium } from 'playwright-core'
import { api, login } from './client.mjs'
import { convite, copy, pasted } from './convite.mjs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

import { mount, transmit } from './visual.mjs'
import { once } from 'node:events'
const visual = process.argv.includes('--overlay')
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
  if (visual) await mount(source, sourceLink)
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
    ([id, g, visual]) => {
      window.app = publish(
        'wss://streamer-space-signaling.lucas02007.workers.dev/rooms/' +
          id +
          '/signal',
        id,
        g,
        visual,
      )
      if (visual) return
      let i = 0
      setInterval(() => app.post('Mensagem de teste ' + ++i), 2000)
    },
    [id, JSON.parse(grant.body), visual],
  )
  const controller = new AbortController()
  const running =
    visual &&
    transmit(source, page, controller.signal).catch(() => {
      console.error('Falha ao transmitir a overlay.')
      input.close()
    })
  const stop = () => input.close()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const timer = setTimeout(stop, 14 * 60 * 1000)
  try {
    console.log(
      visual
        ? 'Use uma fonte de navegador 1280 × 720. Enter gera outro link. Digite sair para encerrar. Limite de 14 minutos.'
        : 'Abra https://live.streamerspace.com.br/teste-chat/ no Windows.\nEnter gera outro convite. Digite sair para encerrar. O teste termina em 14 minutos.',
    )
    const issue = async () => {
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
