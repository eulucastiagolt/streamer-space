import {
  createHmac,
  randomBytes,
  timingSafeEqual,
  randomUUID,
} from 'node:crypto'
import { z } from 'zod'
import { desktopIdentity } from './desktop-jwt.ts'
import {
  canonical,
  drain,
  issue,
  pilot,
  pilotSlot,
  productionWidgets,
  relayLink,
  widgetSlot,
  staging,
  reply,
  secret,
} from './overlay-worker.ts'
import {
  deviceAttemptAllowed,
  deviceDb,
  deviceHash,
} from './device-sessions.ts'

export const live = 'https://live.streamerspace.com.br'
export function enabled(url: URL) {
  return (
    url.origin === live &&
    process.env.OVERLAY_HTTPS === 'true' &&
    /^[a-f0-9]{64}$/.test(process.env.OVERLAY_KEY || '')
  )
}
function iceServers() {
  const { STUN_URL, TURN_URL, TURN_SECRET } = process.env
  const servers: RTCIceServer[] = []
  if (STUN_URL) servers.push({ urls: STUN_URL })
  if (TURN_URL && TURN_SECRET) {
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
const uuid = z.string().uuid()
const address = { peerId: uuid, sessionId: uuid }
const frame = z.discriminatedUnion('type', [
  z
    .object({
      ...address,
      type: z.literal('offer'),
      sdp: z.string().max(24576),
    })
    .strict(),
  z
    .object({
      ...address,
      type: z.literal('answer'),
      sdp: z.string().max(24576),
    })
    .strict(),
  z
    .object({
      ...address,
      type: z.literal('ice-candidate'),
      candidate: z.object({
        candidate: z.string().max(2048),
        sdpMid: z.string().nullish(),
        sdpMLineIndex: z.number().int().nullish(),
        usernameFragment: z.string().nullish(),
      }),
    })
    .strict(),
])
const packet = z
  .object({
    overlayId: uuid,
    role: z.enum(['publisher', 'receiver']),
    ticket: z
      .string()
      .regex(/^[\w-]{43}$/)
      .optional(),
    close: z.boolean().optional(),
    frames: z.array(frame).max(64),
  })
  .strict()
type Packet = z.infer<typeof packet>
type Peer = {
  id: string
  hash: string
  role: Packet['role']
  seen: number
  session?: string
  phase?: 'offer' | 'answer'
  queue: object[]
  window: number
  count: number
}

function leave(room: Peer[], peer: Peer) {
  room.splice(room.indexOf(peer), 1)
  for (const other of room) {
    if (other.role === peer.role) continue
    const r = peer.role === 'receiver' ? peer : other
    other.queue = other.queue.filter((m: any) => m.sessionId !== r.session)
    other.queue.push({ type: 'left', peerId: peer.id, sessionId: r.session })
    delete r.session
  }
}
function join(room: Peer[], peer: Peer) {
  for (const other of room) {
    if (other.role === peer.role) continue
    const r = peer.role === 'receiver' ? peer : other
    const sessionId = (r.session = randomUUID())
    r.phase = 'offer'
    peer.queue.push({ type: 'peer', peerId: other.id, sessionId })
    other.queue.push({ type: 'peer', peerId: peer.id, sessionId })
  }
  room.push(peer)
}
function relay(room: Peer[], peer: Peer, frames: Packet['frames']) {
  for (const f of frames) {
    const target = room.find((p) => p.id === f.peerId && p.role !== peer.role)
    if (!target) continue
    const r = peer.role === 'receiver' ? peer : target
    if (f.sessionId !== r.session) continue
    if (f.type !== 'ice-candidate') {
      if (
        f.type !== r.phase ||
        f.type !== (peer.role === 'publisher' ? 'offer' : 'answer')
      )
        continue
      r.phase = f.type === 'offer' ? 'answer' : undefined
    }
    target.queue.push({ ...f, peerId: peer.id })
  }
}
async function signal(
  request: Request,
  token: string,
  sql: ReturnType<typeof deviceDb>,
) {
  if (
    request.method !== 'POST' ||
    !request.headers.get('content-type')?.startsWith('application/json')
  )
    return reply(400)
  const length = Number(request.headers.get('content-length'))
  if (length > 32768) return reply(413)
  const reader = request.body?.getReader()
  if (!reader) return reply(400)
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 32768) {
      await reader.cancel()
      return reply(413)
    }
    chunks.push(value)
  }
  const parsed = packet.safeParse(
    await new Response(Buffer.concat(chunks)).json().catch(() => null),
  )
  if (!parsed.success) return reply(400)
  const { role, overlayId, ticket, frames, close } = parsed.data
  if (!ticket && (close || frames.length)) return reply(400)
  const owner = role === 'publisher' ? (await desktopIdentity(token))?.id : null
  if (role === 'publisher' && !owner) return reply(401)
  if (
    role === 'receiver' &&
    (request.headers.get('origin') !== live || !/^[-\w]{43}$/.test(token))
  )
    return reply(401)
  const key = ticket || randomBytes(32).toString('base64url')
  const hash = deviceHash(key)
  for (let attempt = 0; attempt < 6; attempt++) {
    const [link] = await sql`SELECT * FROM ss_overlays WHERE id=${overlayId}`
    if (!link?.nonce) return reply(403)
    if (
      role === 'publisher'
        ? link.account_id !== owner
        : !timingSafeEqual(
            Buffer.from(token),
            Buffer.from(secret(link as { id: string; nonce: string })),
          )
    )
      return reply(403)
    const room: Peer[] = link.room
    const now = Date.now()
    for (const p of [...room]) if (now - p.seen > 35000) leave(room, p)
    let peer = room.find((p) => p.hash === hash && p.role === role)
    if (ticket && !peer) return reply(role === 'publisher' ? 409 : 410)
    if (!peer) {
      const pub = room.find((p) => p.role === 'publisher')
      if (role === 'publisher' && pub) leave(room, pub)
      if (
        role === 'receiver' &&
        room.filter((p) => p.role === 'receiver').length >= 12
      )
        return reply(429)
      peer = {
        id: randomUUID(),
        hash,
        role,
        seen: now,
        queue: [],
        window: now,
        count: 0,
      }
      join(room, peer)
    }
    if (now - peer.window >= 1000) {
      peer.window = now
      peer.count = 0
    }
    if ((peer.count += frames.length + 1) > 120) return reply(429)
    peer.seen = now
    if (close) leave(room, peer)
    else relay(room, peer, frames)
    const messages = peer.queue
    peer.queue = []
    const state = JSON.stringify(room)
    if (
      Buffer.byteLength(state) > 524288 ||
      room.some((p) => p.queue.length > 512)
    )
      return reply(429)
    const updated =
      await sql`UPDATE ss_overlays SET room=${state}::jsonb,revision=revision+1,expires_at=now()+interval '35 seconds' WHERE id=${overlayId} AND revision=${link.revision} RETURNING id`
    if (!updated.length) continue
    return reply(200, {
      ticket: key,
      messages: [
        ...(!ticket
          ? [{ type: 'ready', peerId: peer.id, iceServers: iceServers() }]
          : []),
        ...messages,
        { type: 'lease' },
      ],
    })
  }
  return reply(503)
}

export async function overlayApi(request: Request) {
  const url = new URL(request.url)
  if (!enabled(url) || url.search) return reply(404)
  const token = /^Bearer ([\w.-]{1,8192})$/.exec(
    request.headers.get('authorization') || '',
  )?.[1]
  if (!token) return reply(401)
  try {
    const pathname = url.pathname.replace(/\/$/, '')
    const versioned = pathname.startsWith('/api/v1/overlays/links')
    const production = productionWidgets()
    const path =
      staging() || production
        ? pathname.replace(/^\/api\/v1\/overlays(?=\/links(?:\/|$))/, '')
        : pathname
    const relay =
      process.env.OVERLAY_HTML_WS === 'yes' &&
      (production || (staging() && !!process.env.OVERLAY_HTML_ISSUER)) &&
      request.headers.get('X-Overlay-Transport') === 'ss-html-ws-v1'
    const method = request.method
    const ticket = /^\/api\/v1\/overlays\/([^/]+)\/(publisher|receiver)$/.exec(
      path,
    )
    if (ticket && !staging() && !production) return reply(404)
    const sql = deviceDb()
    if (staging() || (production && (ticket || versioned))) {
      const origin = request.headers.get('origin')
      if (origin !== null && origin !== live) return reply(403)
      if (ticket) {
        const [, id, role] = ticket
        if (
          !canonical.test(id) ||
          method !== 'POST' ||
          (request.body && request.headers.get('content-length') !== '0')
        )
          return reply(400)
        if (
          role === 'receiver' &&
          (origin !== live || !/^[\w-]{43}$/.test(token))
        )
          return reply(403)
        const user = role === 'publisher' ? await desktopIdentity(token) : null
        if (role === 'publisher' && !user) return reply(401)
        if (!(await deviceAttemptAllowed('overlay:' + id + ':' + role, 60)))
          return reply(429)
        return await issue(id, user, token, relay)
      }
      if (!path.startsWith('/links')) return reply(404)
    }
    if (url.pathname === '/api/v1/overlays/signal')
      return await signal(request, token, sql)
    const user = await desktopIdentity(token)
    if (!user) return reply(401)
    if (staging()) {
      if (!(await pilot(user.id))) return reply(403)
    }
    if (staging() || production) {
      if (!(await deviceAttemptAllowed('links:' + user.id, 30)))
        return reply(429)
    }
    if (path === '/links' && method === 'GET')
      return reply(
        200,
        await sql`SELECT id,slot,(nonce IS NOT NULL)::int AS active FROM ss_overlays WHERE account_id=${user.id}`,
      )
    const slot = /^\/links\/by-slot\/([a-z0-9_-]{1,64})$/.exec(path)?.[1]
    const id = /^\/links\/([a-f0-9-]{36})\/credential$/.exec(path)?.[1]
    if (
      production &&
      slot &&
      versioned &&
      (!slot.startsWith('html-') || !widgetSlot.test(slot))
    )
      return reply(403)
    if (staging() && slot && slot !== pilotSlot && !widgetSlot.test(slot))
      return reply(403)
    const nonce = randomBytes(32).toString('hex')
    let link,
      status = 200
    if (slot && method === 'PUT') {
      const rows =
        await sql`INSERT INTO ss_overlays(account_id,slot,nonce) VALUES(${user.id},${slot},${nonce}) ON CONFLICT(account_id,slot) DO NOTHING RETURNING id,slot,nonce`
      if (rows.length) {
        link = rows[0]
        status = 201
      } else
        [link] =
          await sql`SELECT id,slot,nonce FROM ss_overlays WHERE account_id=${user.id} AND slot=${slot}`
    } else if (
      id &&
      uuid.safeParse(id).success &&
      ['DELETE', 'POST'].includes(method)
    ) {
      ;[link] =
        await sql`UPDATE ss_overlays SET nonce=${method === 'DELETE' ? null : nonce},room='[]',expires_at=NULL,revision=revision+1 WHERE account_id=${user.id} AND id=${id} AND (${!staging()} OR slot=${pilotSlot} OR slot ~ ${widgetSlot.source}) RETURNING id,slot,nonce`
    }
    if (!link) return reply(404)
    if (id && (staging() || (production && link.slot.startsWith('html-'))))
      await drain(link.id)
    if (method === 'DELETE') return reply(204)
    if (
      (staging() || (production && link.slot.startsWith('html-'))) &&
      widgetSlot.test(link.slot)
    )
      return reply(status, {
        id: link.id,
        slot: link.slot,
        active: !!link.nonce,
        ...(relay &&
        method === 'PUT' &&
        link.slot.startsWith('html-') &&
        link.nonce
          ? await relayLink(link.id, user.id, link.nonce)
          : {}),
      })
    return reply(status, {
      id: link.id,
      slot: link.slot,
      url: link.nonce
        ? live +
          (staging() ? '/o/' : '/p2p/') +
          link.id +
          '#' +
          secret(link as { id: string; nonce: string })
        : null,
    })
  } catch {
    return reply(503)
  }
}
