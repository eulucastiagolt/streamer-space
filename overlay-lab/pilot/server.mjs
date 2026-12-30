import { registerHooks } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { randomUUID } from 'node:crypto'

const read = (file) => readFileSync(file, 'utf8').trim()
const issuer = 'https://pilot.invalid'
Object.assign(process.env, {
  STREAMER_ACCOUNTS_DATABASE_URL:
    'postgres://postgres:' + read('/run/pilot/db') + '@db:5432/pilot',
  STREAMER_DEVICE_JWT_SECRET: read('/run/pilot/jwt'),
  STREAMER_WEB_AUTH_ISSUER: issuer,
  OVERLAY_KEY: read('/run/pilot/overlay'),
  OVERLAY_STAGING_ISSUER: read('/run/issuer'),
  OVERLAY_HTML_ISSUER: existsSync('/run/pilot/html-issuer')
    ? read('/run/pilot/html-issuer')
    : '',
  OVERLAY_WORKER: 'staging',
  OVERLAY_HTTPS: 'true',
  CONTEXT: 'pilot',
})
registerHooks({
  resolve(name, context, next) {
    if (name === '@neondatabase/serverless')
      return {
        url: new URL('./postgres.mjs', import.meta.url).href,
        shortCircuit: true,
      }
    return next(name, context)
  },
  load(url, context, next) {
    if (!url.endsWith('?raw')) return next(url, context)
    return {
      shortCircuit: true,
      format: 'module',
      source: 'export default ' + JSON.stringify(read(new URL(url))),
    }
  },
})
const { pool } = await import('./postgres.mjs')
const { accountId } = await import('../../src/lib/streamer-account.ts')
const { startDevice, decideDevice, pollDevice, refreshDevice, reply } =
  await import('../../src/lib/device.ts')
const { desktopIdentity } = await import('../../src/lib/desktop-jwt.ts')
const { overlayApi, live } = await import('../../src/lib/overlay-api.ts')
const { sweep } = await import('../../src/lib/overlay-worker.ts')
const { GET } = await import('../../src/pages/o/[id].ts')
const accounts = []
await pool.query(
  'CREATE SCHEMA IF NOT EXISTS neon_auth; CREATE TABLE IF NOT EXISTS neon_auth."user"(id uuid PRIMARY KEY,banned boolean DEFAULT false)',
)
for (const migration of [
  '001-streamer-accounts',
  '009-desktop',
  '012-desktop-sessions',
  '017-device-names',
  '037-overlays',
]) {
  await pool.query(read('../../db/migrations/' + migration + '.sql'))
}
await pool.query(read('../../db/homologacao/overlay-worker.sql'))
for (const name of ['Piloto A', 'Piloto B']) {
  const existing = await pool.query(
    'SELECT id FROM streamer_accounts WHERE display_name=$1',
    [name],
  )
  if (existing.rowCount) {
    accounts.push(existing.rows[0].id)
    continue
  }
  const subject = randomUUID(),
    id = accountId(issuer, subject)
  await pool.query(
    'WITH u AS (INSERT INTO neon_auth."user"(id) VALUES ($1) RETURNING id), a AS (INSERT INTO streamer_accounts(id,display_name) VALUES ($2,$3) RETURNING id) INSERT INTO ss_overlay_pilots SELECT a.id,u.id FROM a,u',
    [subject, id, name],
  )
  accounts.push(id)
}
async function clean() {
  try {
    await sweep()
  } catch {
    console.error('Falha ao revogar sala')
  }
  setTimeout(clean, 60000)
}
await clean()
let receiver = false
process.on('SIGUSR2', () => {
  receiver = true
  console.log('Receptor habilitado')
})
process.on('SIGHUP', () => {
  process.env.OVERLAY_HTML_WS = 'no'
})
process.on('SIGINT', () => shutdown(true))
process.on('SIGTERM', () => shutdown(false))
async function shutdown(all) {
  process.env.OVERLAY_HTTPS = 'false'
  try {
    if (!all)
      await pool.query(
        "UPDATE ss_overlays SET nonce=NULL,room='[]',expires_at=NULL,revision=revision+1 WHERE slot='chat-principal' AND nonce IS NOT NULL",
      )
    await sweep(all)
    console.log(
      all
        ? 'Salas revogadas'
        : 'Servidor parado. Links de widgets preservados.',
    )
    process.exit(0)
  } catch {
    console.error('Revogação pendente')
    process.exit(1)
  }
}
async function account(req, url, body) {
  const path = url.pathname
  if (
    req.method === 'GET' &&
    ['/conta/desktop/', '/conta/', '/'].includes(path)
  ) {
    return new Response(
      `<!doctype html><html lang="pt-BR"><meta charset=utf-8><title>Homologação</title><h1>Vincular desktop de teste</h1><form method=post action="/conta/desktop/"><label>Código do aplicativo <input name=code required autocomplete=off></label><label>Conta <select name=account><option value=0>Piloto A</option><option value=1>Piloto B</option></select></label><button>Autorizar neste computador</button></form></html>`,
      {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy':
            "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
          'Referrer-Policy': 'no-referrer',
          'Cache-Control': 'no-store',
        },
      },
    )
  }
  if (req.method === 'GET' && path === '/api/v1/account/me') {
    const user = await desktopIdentity(
      req.headers.authorization?.replace(/^Bearer /, '') || '',
    )
    return user
      ? reply(200, {
          account: {
            id: user.id,
            name: accounts[0] === user.id ? 'Piloto A' : 'Piloto B',
            expiresAt: user.expiresAt,
          },
        })
      : reply(401)
  }
  if (
    req.method !== 'POST' ||
    (req.headers.origin && req.headers.origin !== url.origin)
  )
    return reply(403)
  const ip = 'loopback'
  if (path === '/conta/desktop/') {
    const form = new URLSearchParams(body)
    if (
      req.headers.origin !== url.origin ||
      !/^([01])$/.test(form.get('account'))
    )
      return reply(403)
    const status = await decideDevice(
      ip,
      accounts[form.get('account')],
      form.get('code') || '',
      true,
    )
    return new Response(
      status === 200
        ? 'Dispositivo autorizado. Volte ao aplicativo.'
        : 'Confira o código e tente de novo.',
      { status, headers: { 'Cache-Control': 'no-store' } },
    )
  }
  let data
  try {
    data = JSON.parse(body || '{}')
  } catch {
    return reply(400)
  }
  if (path === '/api/v1/account/device/start')
    return startDevice(ip, 'Desktop 1.160.0')
  if (path === '/api/v1/account/device/token')
    return pollDevice(ip, data?.deviceCode)
  if (path === '/api/v1/account/device/refresh')
    return refreshDevice(data?.refreshToken)
  return reply(404)
}
async function route(req) {
  const tls = !!req.socket.encrypted
  const host = req.headers.host
  if (
    tls
      ? host !== new URL(live).host
      : !['localhost:14321', '127.0.0.1:14321'].includes(host)
  )
    return reply(403)
  const origin = tls ? live : 'http://' + host
  const url = new URL(req.url, origin)
  if (url.origin !== origin || !req.url.startsWith('/')) return reply(403)
  let body = ''
  for await (const chunk of req) {
    if (tls || body.length + chunk.length > 4096) return reply(400)
    body += chunk
  }
  if (!tls) return account(req, url, body)
  if (url.pathname.startsWith('/o/')) {
    if (!receiver || req.method !== 'GET') return reply(404)
    return GET({ url, params: { id: url.pathname.slice(3) } })
  }
  if (!receiver && url.pathname.replace(/\/$/, '').endsWith('/receiver'))
    return reply(404)
  return overlayApi(
    new Request(url, { method: req.method, headers: req.headers }),
  )
}
async function serve(req, res) {
  try {
    const result = await route(req)
    res.writeHead(result.status, Object.fromEntries(result.headers))
    res.end(Buffer.from(await result.arrayBuffer()))
  } catch {
    res.writeHead(503, { 'Cache-Control': 'no-store' })
    res.end()
  }
}
http.createServer(serve).listen(14321)
https
  .createServer(
    { key: read('/run/pilot/live.key'), cert: read('/run/pilot/live.pem') },
    serve,
  )
  .on('upgrade', (req, socket, head) => {
    const token = req.headers.authorization
    if (
      req.method !== 'GET' ||
      req.headers.host !== new URL(live).host ||
      req.headers.origin ||
      !/^Bearer [a-f0-9]{64}\.[a-f0-9]{64}$/.test(token) ||
      !/^\/api\/v1\/overlays\/[a-f0-9-]{36}\/ws$/.test(req.url) ||
      !req.headers['sec-websocket-key']
    )
      return socket.destroy()
    const upstream = https.request({
      hostname: 'streamer-space-html-pilot.lucas02007.workers.dev',
      path: req.url,
      headers: {
        Authorization: token,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': req.headers['sec-websocket-key'],
        'Sec-WebSocket-Version': '13',
      },
    })
    socket.on('error', () => socket.destroy())
    socket.on('close', () => upstream.destroy())
    upstream.on('error', () => socket.destroy())
    upstream.on('response', (res) => {
      res.resume()
      socket.end(
        'HTTP/1.1 ' + res.statusCode + ' Rejected\r\nConnection: close\r\n\r\n',
      )
    })
    upstream.on('upgrade', (res, remote, extra) => {
      remote.on('error', () => socket.destroy())
      socket.on('close', () => remote.destroy())
      remote.on('close', () => socket.destroy())
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
          res.headers['sec-websocket-accept'] +
          '\r\n\r\n',
      )
      socket.write(extra)
      remote.write(head)
      remote.pipe(socket).pipe(remote)
    })
    upstream.end()
  })
  .listen(8443)
console.log('API pronta')
