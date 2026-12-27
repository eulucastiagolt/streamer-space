import { relay, transport, frameLimit } from './relay.mjs'
import { DurableObject } from 'cloudflare:workers'

const dailyConnections = 70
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
    if (url.origin === origin) {
      if (url.pathname.startsWith('/api/v1/overlays/')) {
        if (!url.pathname.endsWith('/ws')) return fetch(req)
      } else if (url.pathname !== '/rooms/exchange' && !url.pathname.endsWith('/signal')) {
        return reject(404)
      }
    }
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
    const path =
      env.HTML_WS === 'yes'
        ? url.pathname.replace(
            /^\/api\/v1\/overlays\/([a-f0-9-]+)\/ws$/,
            '/rooms/$1/ws',
          )
        : url.pathname
    const match =
      /^\/rooms\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\/(publisher|widget|receiver|signal|revoke|relay|ws|usage|source)$/.exec(
        path,
      )
    if (!match || !env.ISSUER_KEY) return reject(404)
    const [, id, action] = match
    const bearer = action === 'ws'
    if (['ws', 'relay', 'usage', 'source'].includes(action) && env.HTML_WS !== 'yes')
      return reject(404)
    if (bearer || action === 'signal') {
      const credential = bearer
        ? /^Bearer ([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(
            req.headers.get('Authorization'),
          )
        : /^ss-v1,\s*([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(
            req.headers.get('Sec-WebSocket-Protocol'),
          )
      if (
        req.method !== 'GET' ||
        req.headers.get('Upgrade')?.toLowerCase() !== 'websocket' ||
        (bearer
          ? req.headers.has('Origin')
          : ![origin, widgets(env)].includes(req.headers.get('Origin'))) ||
        !credential
      )
        return reject()
      const [, code, mac] = credential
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
    if (action === 'usage')
      return Response.json(await env.ROOM.getByName('ws-budget').budget(false))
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

  budget(reserve) {
    const day = new Date().toISOString().slice(0, 10)
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS usage(day TEXT PRIMARY KEY, sessions INTEGER)',
    )
    if (reserve)
      this.sql.exec(
        'INSERT INTO usage VALUES(?,1) ON CONFLICT(day) DO UPDATE SET sessions=sessions+1 WHERE sessions<?',
        day,
        dailyConnections,
      )
    const accepted =
      reserve && this.sql.exec('SELECT changes() n').one().n === 1
    const sessions =
      this.sql.exec('SELECT sessions FROM usage WHERE day=?', day).toArray()[0]
        ?.sessions || 0
    const allowed = reserve ? accepted : sessions < dailyConnections
    if (reserve) return { allowed }
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS totals(day TEXT PRIMARY KEY, frames INTEGER, seconds INTEGER)',
    )
    const totals = this.sql
      .exec('SELECT frames,seconds FROM totals WHERE day=?', day)
      .toArray()[0] ?? { frames: 0, seconds: 0 }
    return {
      day,
      sessions,
      allowed,
      transport,
      reservedFrames: sessions * frameLimit,
      ...totals,
    }
  }

  record(started, frames) {
    const day = new Date(started).toISOString().slice(0, 10)
    const seconds = Math.ceil((Date.now() - started) / 1000)
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS totals(day TEXT PRIMARY KEY, frames INTEGER, seconds INTEGER)',
    )
    this.sql.exec(
      'INSERT INTO totals VALUES(?,?,?) ON CONFLICT(day) DO UPDATE SET frames=frames+excluded.frames,seconds=seconds+excluded.seconds',
      day,
      frames,
      seconds,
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
    const [id, action] = new URL(req.url).pathname.split('/').slice(-2)
    if (
      action === 'widget' ||
      action === 'revoke' ||
      (['source', 'relay', 'ws', 'signal', 'exchange'].includes(action) &&
        this.env.HTML_WS === 'yes')
    )
      return this.ctx.blockConcurrencyWhile(() => this.handle(req, id, action))
    return this.handle(req, id, action)
  }

  async handle(req, id, action) {
    if (action === 'revoke') {
      this.sql.exec('DELETE FROM tickets')
      for (const ws of this.sockets()) {
        if (!ws.deserializeAttachment().relay) send(ws, { type: 'revoked' })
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
    if (['source', 'widget', 'relay'].includes(action)) {
      let source = await this.ctx.storage.get('widget')
      if (!source) {
        source = sourceId()
        await this.ctx.storage.put('widget', source)
      }
      await this.env.ROOM.getByName('widget:' + source).register(id, null)
      if (action === 'source')
        return Response.json({ source }, { headers: { 'Cache-Control': 'no-store' } })
      role = action + ':' + source
    }
    let relayed = false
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
      relayed = state.relay
      role = 'source:' + state.peerId
    }
    if (
      (relayed || action === 'relay') &&
      !(await this.env.ROOM.getByName('ws-budget').budget(false)).allowed
    )
      return reject(429)
    if (action !== 'signal' && action !== 'ws') {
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
          ...(relayed ? { transport } : {}),
          ticket: ticket + '.' + mac,
          expiresIn: 60,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    }
    const ticket =
      action === 'ws'
        ? req.headers.get('Authorization').slice(7, 71)
        : req.headers
            .get('Sec-WebSocket-Protocol')
            .split(',')[1]
            .trim()
            .split('.')[0]
    const grant = this.sql
      .exec('DELETE FROM tickets WHERE code=? RETURNING role', ticket)
      .toArray()[0]
    if (
      !grant ||
      (action === 'ws') !== grant.role.startsWith('relay:') ||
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
    const streaming = action === 'ws' || !!owner?.relay
    const widget = action === 'ws' || grant.role.startsWith('widget:')
    const source = widget ? grant.role.split(':')[1] : null
    if (widget) grant.role = 'publisher'
    const publisher = grant.role === 'publisher'
    if (streaming) {
      if (
        !publisher &&
        peers.filter((p) => p.deserializeAttachment().role === 'receiver')
          .length >= 16
      )
        return reject(429)
      if (!(await this.env.ROOM.getByName('ws-budget').budget(true)).allowed)
        return reject(429)
      if (publisher) for (const old of peers) old.close(4009, 'replaced')
    } else if (
      peers.filter((ws) => ws.deserializeAttachment().role === grant.role)
        .length >= (publisher ? 1 : 8)
    )
      return reject(409)
    const [client, ws] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(ws)
    ws.serializeAttachment({
      role: grant.role,
      relay: streaming,
      started: now,
      frames: 0,
      bytes: 0,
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
    if (streaming) {
      if (publisher) send(ws, { type: 'ready', source })
      else {
        const parent = peers.find(
          (p) => open(p) && p.deserializeAttachment().peerId === owner.peerId,
        )
        if (!parent) ws.close(4001)
        else
          send(parent, {
            type: 'open',
            peer: ws.deserializeAttachment().peerId,
          })
      }
      await this.schedule()
      return new Response(null, {
        status: 101,
        webSocket: client,
        headers: publisher ? {} : { 'Sec-WebSocket-Protocol': 'ss-v1' },
      })
    }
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
    const state = ws.deserializeAttachment()
    if (state.relay) return relay(ws, state, data, this.sockets())
    if (typeof data !== 'string' || data.length > 32768) return ws.close(1009)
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
      if (state.relay) {
        if (dest.sourceOwner === state.peerId) other.close(4001)
        if (state.sourceOwner === dest.peerId)
          send(other, { type: 'closed', peer: state.peerId })
        continue
      }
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
    if (state.relay && state.started)
      return this.env.ROOM.getByName('ws-budget').record(
        state.started,
        state.frames,
      )
  }
}
