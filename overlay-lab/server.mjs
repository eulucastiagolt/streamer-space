import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import {
  randomUUID,
  randomBytes,
  createHmac,
  timingSafeEqual,
} from 'node:crypto'
import { WebSocketServer } from 'ws'
import { desktopIdentity } from '../src/lib/desktop-jwt.ts'

import { pathToFileURL } from 'node:url'

const origin = 'https://live.streamerspace.com.br'
function ice() {
  const { STUN_URL, TURN_URL, TURN_SECRET } = process.env
  const servers = []
  if (STUN_URL) servers.push({ urls: STUN_URL })
  if (TURN_URL) {
    const username = Math.floor(Date.now() / 1000) + 3600 + ':' + randomUUID()
    servers.push({
      urls: TURN_URL,
      username,
      credential: createHmac('sha1', TURN_SECRET)
        .update(username)
        .digest('base64'),
    })
  }
  return servers
}

export function service(file, key, identify = desktopIdentity) {
  if (!key || !/^[a-f0-9]{64}$/.test(key)) throw Error('OVERLAY_KEY')
  const secret = (link) =>
    createHmac('sha256', Buffer.from(key, 'hex'))
      .update(link.id + ':' + link.nonce)
      .digest('base64url')
  const describe = (link) => ({
    id: link.id,
    slot: link.slot,
    url: link.nonce ? origin + '/o/' + link.id + '#' + secret(link) : null,
  })
  const db = new DatabaseSync(file)
  db.exec(
    'CREATE TABLE IF NOT EXISTS overlays(id TEXT PRIMARY KEY, owner TEXT NOT NULL, slot TEXT NOT NULL, nonce TEXT, UNIQUE(owner,slot))',
  )
  const lookup = db.prepare('SELECT * FROM overlays WHERE id=?')
  const rooms = new Map()
  const server = createServer(async (req, res) => {
    const reply = (status, data) =>
      res
        .writeHead(status, {
          'Cache-Control': 'no-store',
          'Content-Type': 'application/json',
        })
        .end(JSON.stringify(data))
    try {
      const token = /^Bearer ([\w.-]{1,8192})$/.exec(
        req.headers.authorization || '',
      )?.[1]
      const user = token && (await identify(token))
      if (!user) return reply(401)
      if (req.url === '/links' && req.method === 'GET')
        return reply(
          200,
          db
            .prepare(
              'SELECT id,slot,nonce IS NOT NULL AS active FROM overlays WHERE owner=?',
            )
            .all(user.id),
        )
      const slot = /^\/links\/by-slot\/([a-z0-9_-]{1,64})$/.exec(req.url)?.[1]
      if (slot && req.method === 'PUT') {
        const created = db
          .prepare(
            'INSERT INTO overlays VALUES(?,?,?,?) ON CONFLICT(owner,slot) DO NOTHING',
          )
          .run(
            randomUUID(),
            user.id,
            slot,
            randomBytes(32).toString('hex'),
          ).changes
        const link = db
          .prepare('SELECT * FROM overlays WHERE owner=? AND slot=?')
          .get(user.id, slot)
        return reply(created ? 201 : 200, describe(link))
      }
      const id = /^\/links\/([a-f0-9-]{36})\/credential$/.exec(req.url)?.[1]
      if (id && ['DELETE', 'POST'].includes(req.method)) {
        const nonce =
          req.method === 'POST' ? randomBytes(32).toString('hex') : null
        const link = db
          .prepare(
            'UPDATE overlays SET nonce=? WHERE id=? AND owner=? RETURNING *',
          )
          .get(nonce, id, user.id)
        if (!link) return reply(404)
        for (const p of [...(rooms.get(id) || [])]) p.stop(4003, 'revoked')
        return nonce ? reply(200, describe(link)) : reply(204)
      }
      reply(404)
    } catch {
      reply(503)
    }
  })
  const wss = new WebSocketServer({
    server,
    path: '/signal',
    maxPayload: 32768,
  })
  wss.on('connection', (ws, req) => {
    const peerId = randomUUID()
    let version,
      room,
      role,
      id,
      token,
      owner,
      authenticating,
      closed = false,
      rate = 0
    const send = (data) => {
      if (ws.readyState === 1) ws.send(JSON.stringify(data))
    }
    const peer = { peerId, send, stop, role: null }
    const publisher = () => [...room].find((p) => p.role === 'publisher')
    function pair(r) {
      const pub = publisher()
      if (!pub) return
      r.sessionId = randomUUID()
      r.phase = 'offer'
      const sessionId = r.sessionId
      r.send({ type: 'peer', peerId: pub.peerId, sessionId })
      pub.send({ type: 'peer', peerId: r.peerId, sessionId })
    }
    function stop(code = 4000, reason = 'closed') {
      if (closed) return
      closed = true
      clearInterval(tick)
      clearTimeout(deadline)
      if (room) {
        room.delete(peer)
        if (!room.size) rooms.delete(id)
        for (const other of room) {
          if (other.role === role) continue
          const r = role === 'publisher' ? other : peer
          if (r.sessionId)
            other.send({ type: 'left', peerId, sessionId: r.sessionId })
          r.sessionId = null
        }
      }
      if (reason === 'revoked') send({ type: 'revoked' })
      ws.close(code, reason)
    }
    ws.on('error', () => stop())
    ws.on('close', () => stop())
    let deadline = setTimeout(() => stop(), 10000)
    let renewing = false,
      seconds = 0,
      lastSeen = Date.now()
    const tick = setInterval(async () => {
      rate = 0
      if (Date.now() - lastSeen > 35000) return stop()
      if (!room || ++seconds % 15) return
      if (renewing) return stop()
      renewing = true
      try {
        if (role === 'publisher' && (await identify(token))?.id !== owner)
          return stop(4001, 'expired')
        if (closed) return
        if (lookup.get(id)?.nonce !== version) return stop(4003, 'revoked')
        send({ type: 'lease' })
      } catch {
        stop()
      } finally {
        renewing = false
      }
    }, 1000)
    ws.on('message', async (raw, binary) => {
      if (closed) return
      if (binary || ++rate > 120 || ws.bufferedAmount > 262144)
        return stop(4008)
      try {
        lastSeen = Date.now()
        const m = JSON.parse(raw.toString())
        if (!room) {
          if (
            authenticating ||
            m.type !== 'auth' ||
            !/^[a-f0-9-]{36}$/.test(m.overlayId) ||
            typeof m.token !== 'string' ||
            m.token.length > 8192
          )
            return stop(4001)
          authenticating = true
          role = m.role
          id = m.overlayId
          token = m.token
          if (role === 'publisher') owner = (await identify(token))?.id
          if (closed) return
          const link = lookup.get(id)
          if (
            !link?.nonce ||
            !(role === 'publisher'
              ? owner === link.owner
              : role === 'receiver' &&
                req.headers.origin === origin &&
                /^[A-Za-z0-9_-]{43}$/.test(token) &&
                timingSafeEqual(Buffer.from(token), Buffer.from(secret(link))))
          )
            return stop(4001, 'denied')
          clearTimeout(deadline)
          version = link.nonce
          room = rooms.get(id) || new Set()
          if (role === 'publisher') publisher()?.stop(4009, 'replaced')
          rooms.set(id, room)
          peer.role = role
          room.add(peer)
          send({ type: 'ready', peerId, iceServers: ice() })
          if (role === 'publisher') {
            for (const r of room) if (r !== peer) pair(r)
          } else pair(peer)
          return
        }
        if (m.type === 'heartbeat') {
          send({ type: 'pong' })
          return
        }
        const target = [...room].find(
          (p) => p.peerId === m.peerId && p.role !== role,
        )
        const r = role === 'receiver' ? peer : target
        if (!target || !r.sessionId || m.sessionId !== r.sessionId) return
        const out = { type: m.type, peerId, sessionId: r.sessionId }
        if (
          m.type === 'ice-candidate' &&
          typeof m.candidate?.candidate === 'string'
        )
          out.candidate = m.candidate
        else if (
          m.type === r.phase &&
          typeof m.sdp === 'string' &&
          m.type === (role === 'publisher' ? 'offer' : 'answer')
        ) {
          r.phase = m.type === 'offer' ? 'answer' : null
          out.sdp = m.sdp
        } else return
        target.send(out)
      } catch {
        stop(4002)
      }
    })
  })
  server.on('close', () => db.close())
  return server
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (!process.env.OVERLAY_DB) throw Error('OVERLAY_DB')
  service(process.env.OVERLAY_DB, process.env.OVERLAY_KEY).listen(
    8080,
    '127.0.0.1',
  )
}
