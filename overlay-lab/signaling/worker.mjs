import { DurableObject } from 'cloudflare:workers'

const reject = (status = 403) => new Response(null, { status })
const send = (ws, data) => ws.send(JSON.stringify(data))
const widgets = (env) =>
  env.WIDGETS_ORIGIN || 'https://widgets.streamerspace.com.br'
const origin = 'https://live.streamerspace.com.br'
const key = () =>
  crypto.randomUUID().replaceAll('-', '') +
  crypto.randomUUID().replaceAll('-', '')
const open = (ws) => ws.readyState === WebSocket.OPEN

async function tag(secret, id, ticket) {
  const enc = new TextEncoder()
  const signer = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const bytes = await crypto.subtle.sign(
    'HMAC',
    signer,
    enc.encode(id + '/' + ticket),
  )
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
}

function sourceId() {
  return btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))),
  )
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .slice(0, 22)
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url)
    if (url.protocol !== 'https:' || url.search) return reject()
    if (url.pathname === '/health' && req.method === 'GET') {
      return Response.json({
        service: 'streamer-space-signaling',
        configured: !!env.ISSUER_KEY,
      })
    }
    if (url.pathname === '/rooms/exchange' && env.ISSUER_KEY) {
      if (req.headers.get('Origin') !== widgets(env)) return reject()
      const headers = {
        'Access-Control-Allow-Origin': widgets(env),
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'Authorization',
        'Cache-Control': 'no-store',
      }
      if (req.method === 'OPTIONS')
        return new Response(null, { status: 204, headers })
      const grant = /^Bearer ([A-Za-z0-9_-]{22})$/.exec(
        req.headers.get('Authorization') || '',
      )
      const deny = () => new Response(null, { status: 403, headers })
      if (req.method !== 'POST' || !grant) return deny()
      const id = await env.ROOM.getByName('widget:' + grant[1]).lookup()
      if (!id) return deny()
      const result = await env.ROOM.getByName(id).fetch(
        new URL('/rooms/' + id + '/exchange', url),
        {
          method: 'POST',
          headers: { Authorization: grant[0] },
        },
      )
      return new Response(result.body, {
        status: result.status,
        headers: { ...headers, 'Content-Type': 'application/json' },
      })
    }
    const match =
      /^\/rooms\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\/(publisher|widget|receiver|signal|revoke)$/.exec(
        url.pathname,
      )
    if (!match || !env.ISSUER_KEY) return reject(404)
    const [, id, action] = match
    if (action === 'signal') {
      if (
        req.method !== 'GET' ||
        req.headers.get('Upgrade')?.toLowerCase() !== 'websocket' ||
        ![origin, widgets(env)].includes(req.headers.get('Origin')) ||
        !/^ss-v1,\s*[a-f0-9]{64}\.[a-f0-9]{64}$/.test(
          req.headers.get('Sec-WebSocket-Protocol'),
        )
      )
        return reject()
      const [code, mac] = req.headers
        .get('Sec-WebSocket-Protocol')
        .split(',')[1]
        .trim()
        .split('.')
      const enc = new TextEncoder()
      if (
        !crypto.subtle.timingSafeEqual(
          enc.encode(mac),
          enc.encode(await tag(env.ISSUER_KEY, id, code)),
        )
      )
        return reject()
    } else {
      const bytes = new TextEncoder()
      const expected = bytes.encode('Bearer ' + env.ISSUER_KEY)
      const token = bytes.encode(req.headers.get('Authorization') || '')
      if (
        req.method !== 'POST' ||
        req.headers.has('Origin') ||
        token.length !== expected.length ||
        !crypto.subtle.timingSafeEqual(token, expected)
      )
        return reject()
    }
    return env.ROOM.getByName(id).fetch(req)
  },
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(
        '{"type":"heartbeat"}',
        '{"type":"lease"}',
      ),
    )
  }

  async register(id, expires) {
    if (expires) await this.ctx.storage.setAlarm(expires)
    await this.ctx.storage.put('binding', { id, expires })
  }

  async unregister() {
    await this.ctx.storage.delete('binding')
  }

  async lookup() {
    const binding = await this.ctx.storage.get('binding')
    return binding && (!binding.expires || binding.expires > Date.now())
      ? binding.id
      : null
  }

  sockets() {
    return this.ctx.getWebSockets().filter(open)
  }

  async fetch(req) {
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS tickets(code TEXT PRIMARY KEY, role TEXT, expires INTEGER)',
    )
    const [, , id, action] = new URL(req.url).pathname.split('/')
    if (action === 'widget' || action === 'revoke')
      return this.ctx.blockConcurrencyWhile(() => this.handle(req, id, action))
    return this.handle(req, id, action)
  }

  async handle(req, id, action) {
    if (action === 'revoke') {
      this.sql.exec('DELETE FROM tickets')
      for (const ws of this.sockets()) {
        send(ws, { type: 'revoked' })
        ws.close(4003, 'revoked')
      }
      const source = await this.ctx.storage.get('widget')
      if (source) {
        await this.env.ROOM.getByName('widget:' + source).unregister()
        await this.ctx.storage.delete('widget')
      }
      return reject(204)
    }
    const now = Date.now()
    this.sql.exec('DELETE FROM tickets WHERE expires <= ?', now)
    let role = action
    if (action === 'widget') {
      let source = await this.ctx.storage.get('widget')
      if (!source) {
        source = sourceId()
        await this.ctx.storage.put('widget', source)
      }
      await this.env.ROOM.getByName('widget:' + source).register(id, null)
      role = 'widget:' + source
    }
    if (action === 'exchange') {
      const publisher = this.sockets().find(
        (ws) => ws.deserializeAttachment().role === 'publisher',
      )
      const state = publisher?.deserializeAttachment()
      if (!state?.source) {
        const source = await this.ctx.storage.get('widget')
        if (source && req.headers.get('Authorization') === 'Bearer ' + source)
          return reject(503)
        return reject()
      }
      if (
        state.sourceUntil <= now ||
        req.headers.get('Authorization') !== 'Bearer ' + state.source
      )
        return reject()
      if (now - state.window >= 60000)
        Object.assign(state, { window: now, issued: 0 })
      if (++state.issued > 16) return reject(429)
      publisher.serializeAttachment(state)
      role = 'source:' + state.peerId
    }
    if (action !== 'signal') {
      if (this.sql.exec('SELECT count(*) n FROM tickets').one().n >= 24)
        return reject(429)
      const ticket = key()
      this.sql.exec(
        'INSERT INTO tickets VALUES(?,?,?)',
        ticket,
        role,
        now + 60000,
      )
      await this.schedule()
      const mac = await tag(this.env.ISSUER_KEY, id, ticket)
      return Response.json(
        {
          ...(action === 'exchange' ? { id } : {}),
          ticket: ticket + '.' + mac,
          expiresIn: 60,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    }
    const ticket = req.headers
      .get('Sec-WebSocket-Protocol')
      .split(',')[1]
      .trim()
      .split('.')[0]
    const grant = this.sql
      .exec('DELETE FROM tickets WHERE code=? RETURNING role', ticket)
      .toArray()[0]
    if (
      !grant ||
      (req.headers.get('Origin') === widgets(this.env)) !==
        grant.role.startsWith('source:')
    )
      return reject()
    const peers = this.sockets()
    let owner
    if (grant.role.startsWith('source:')) {
      owner = peers
        .map((ws) => ws.deserializeAttachment())
        .find(
          (state) =>
            state.role === 'publisher' &&
            'source:' + state.peerId === grant.role &&
            state.sourceUntil > now,
        )
      if (!owner) return reject()
      grant.role = 'receiver'
    }
    const widget = grant.role.startsWith('widget:')
    const source = widget ? grant.role.slice(7) : null
    if (widget) grant.role = 'publisher'
    const publisher = grant.role === 'publisher'
    if (
      peers.filter((ws) => ws.deserializeAttachment().role === grant.role)
        .length >= (publisher ? 1 : 8)
    )
      return reject(409)
    const [client, ws] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(ws)
    ws.serializeAttachment({
      role: grant.role,
      id,
      ...(widget
        ? { source, sourceUntil: now + 900000, issued: 0, window: now, widget }
        : {}),
      sourceOwner: owner?.peerId,
      expires: owner?.sourceUntil ?? now + 900000,
      peerId: crypto.randomUUID(),
      count: 0,
      since: now,
    })
    send(ws, { type: 'ready', iceServers: [] })
    for (const other of peers) {
      if (other.deserializeAttachment().role === grant.role) continue
      if (publisher && other.deserializeAttachment().sourceOwner) continue
      const receiver = publisher ? other : ws
      const state = receiver.deserializeAttachment()
      state.sessionId = crypto.randomUUID()
      receiver.serializeAttachment(state)
      const message = {
        type: 'peer',
        peerId: state.peerId,
        sessionId: state.sessionId,
      }
      send(receiver, message)
      send(publisher ? ws : other, message)
    }
    await this.schedule()
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { 'Sec-WebSocket-Protocol': 'ss-v1' },
    })
  }

  async schedule() {
    const times = this.sockets().map((ws) => ws.deserializeAttachment().expires)
    const next = this.sql.exec('SELECT min(expires) t FROM tickets').one().t
    if (next) times.push(next)
    if (times.length) await this.ctx.storage.setAlarm(Math.min(...times))
  }

  async alarm() {
    if (await this.ctx.storage.delete('binding')) return
    this.sql.exec('DELETE FROM tickets WHERE expires <= ?', Date.now())
    for (const ws of this.sockets()) {
      if (ws.deserializeAttachment().expires <= Date.now())
        ws.close(4001, 'expired')
    }
    await this.schedule()
  }

  async webSocketMessage(ws, data) {
    if (!open(ws)) return
    if (typeof data !== 'string' || data.length > 32768) return ws.close(1009)
    const state = ws.deserializeAttachment()
    const now = Date.now()
    if (now >= state.expires) return ws.close(4001)
    if (now - state.since > 10000)
      Object.assign(state, { count: 0, since: now })
    if (++state.count > 160) return ws.close(4002)
    ws.serializeAttachment(state)
    let m
    try {
      m = JSON.parse(data)
    } catch {
      return ws.close(4002)
    }
    const publisher = state.role === 'publisher'
    if (publisher && state.id && m?.type === 'source') {
      if (!state.source) {
        const source = sourceId()
        const sourceUntil = Math.min(now + 840000, state.expires)
        await this.env.ROOM.getByName('widget:' + source).register(
          state.id,
          sourceUntil,
        )
        if (!open(ws)) return
        const current = ws.deserializeAttachment()
        if (!current.source) {
          Object.assign(current, {
            source,
            sourceUntil,
            issued: 0,
            window: now,
          })
          ws.serializeAttachment(current)
        }
      }
      return send(ws, {
        type: 'source',
        source: ws.deserializeAttachment().source,
      })
    }
    const out = { type: m?.type, peerId: m?.peerId, sessionId: m?.sessionId }
    if (
      out.type === (publisher ? 'offer' : 'answer') &&
      typeof m.sdp === 'string'
    )
      out.sdp = m.sdp
    else if (
      out.type === 'ice-candidate' &&
      typeof m.candidate?.candidate === 'string' &&
      data.length < 4096
    )
      out.candidate = m.candidate
    else return ws.close(4002)
    for (const other of this.sockets()) {
      const dest = other.deserializeAttachment()
      const receiver = publisher ? dest : state
      if (
        dest.role !== state.role &&
        dest.expires > now &&
        receiver.sessionId &&
        receiver.peerId === out.peerId &&
        receiver.sessionId === out.sessionId
      )
        send(other, out)
    }
  }

  webSocketClose(ws) {
    const state = ws.deserializeAttachment()
    for (const other of this.sockets()) {
      const dest = other.deserializeAttachment()
      if (dest.role === state.role) continue
      if (dest.sourceOwner === state.peerId) {
        other.close(state.widget ? 4001 : 4003, 'ended')
        continue
      }
      const receiver = state.role === 'publisher' ? dest : state
      if (receiver.sessionId)
        send(other, {
          type: 'left',
          peerId: receiver.peerId,
          sessionId: receiver.sessionId,
        })
    }
  }
}
