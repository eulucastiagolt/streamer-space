import { createHmac, timingSafeEqual } from 'node:crypto'
import { Client } from '@neondatabase/serverless'
import { accountId, webAccountIssuer } from './streamer-account.ts'
import { deviceDb } from './device-sessions.ts'

export function reply(status: number, data?: unknown) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json',
    },
  })
}
export function secret(link: { id: string; nonce: string }) {
  return createHmac('sha256', Buffer.from(process.env.OVERLAY_KEY!, 'hex'))
    .update(link.id + ':' + link.nonce)
    .digest('base64url')
}
export const worker = 'https://streamer-space-signaling.lucas02007.workers.dev'
const htmlWorker = 'https://streamer-space-html-pilot.lucas02007.workers.dev'
export const canonical = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
export const pilotSlot = 'chat-principal'
export const widgetSlot =
  /^(?:ticker|(?:widget|html)-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/
export function staging() {
  return (
    process.env.OVERLAY_WORKER === 'staging' &&
    process.env.CONTEXT !== 'production'
  )
}

export function productionWidgets() {
  return (
    (process.env.CONTEXT === 'production' ||
      (!process.env.CONTEXT && process.env.OVERLAY_WORKER === 'production')) &&
    /^[a-f0-9]{64}$/.test(process.env.OVERLAY_PRODUCTION_ISSUER || '')
  )
}

function authorized(row: Record<string, any> | undefined) {
  const issuer = webAccountIssuer()
  return (
    !!issuer && row?.active && accountId(issuer, row.subject) === row.account_id
  )
}

export async function pilot(id: string) {
  const [row] =
    await deviceDb()`SELECT * FROM ss_overlay_access WHERE account_id=${id}`
  return authorized(row)
}

async function post(
  id: string,
  action: 'source' | 'usage' | 'relay' | 'widget' | 'publisher' | 'receiver' | 'revoke',
  html = false,
) {
  const production = productionWidgets()
  const key = production
    ? process.env.OVERLAY_PRODUCTION_ISSUER
    : (html
        ? process.env.OVERLAY_HTML_ISSUER
        : process.env.OVERLAY_STAGING_ISSUER
      )?.trim()
  if (
    !key ||
    !canonical.test(id) ||
    (!production && !staging()) ||
    (production && !html)
  )
    throw Error()
  return fetch(
    (html && !production ? htmlWorker : worker) + '/rooms/' + id + '/' + action,
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    },
  )
}

export async function relayLink(id: string, account: string, nonce: string) {
  const transport = 'ss-html-ws-v1'
  try {
    const response = await post(id, 'usage', true)
    if (!response.ok) return {}
    const usage = await response.json()
    if (usage.transport !== transport || usage.allowed !== true) return {}
  } catch {
    return {}
  }
  let source
  try {
    const response = await post(id, 'source', true)
    if (response.ok) source = (await response.json()).source
  } catch {
    return { transport }
  }
  if (typeof source !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(source))
    return { transport }
  const [current] = await deviceDb()`SELECT id FROM ss_overlays
    WHERE id=${id} AND account_id=${account} AND nonce=${nonce}
    AND NOT EXISTS (SELECT FROM ss_overlay_revocations WHERE id=${id})`
  return current ? { transport, source } : {}
}

export async function drain(id: string) {
  const sql = deviceDb()
  const [pending] =
    await sql`SELECT generation,html FROM ss_overlay_revocations WHERE id=${id}`
  if (!pending) return
  if ((await post(id, 'revoke', pending.html)).status !== 204) throw Error()
  await sql`DELETE FROM ss_overlay_revocations WHERE id=${id} AND generation=${pending.generation}`
}

export async function sweep(revokeAll = false) {
  if (!staging() && !revokeAll) throw Error()
  const sql = deviceDb()
  const rows =
    await sql`SELECT o.id,o.account_id,a.active,a.subject FROM ss_overlays o
    LEFT JOIN ss_overlay_access a USING(account_id) WHERE (slot=${pilotSlot} OR slot ~ ${widgetSlot.source}) AND nonce IS NOT NULL`
  for (const row of rows) {
    if (revokeAll || !authorized(row))
      await sql`UPDATE ss_overlays SET nonce=NULL,room='[]',revision=revision+1,expires_at=NULL WHERE id=${row.id}`
  }
  await retryRevocations()
}

export async function retryRevocations() {
  const sql = deviceDb()
  const pending =
    await sql`SELECT id FROM ss_overlay_revocations ORDER BY queued_at LIMIT 8`
  await Promise.all(pending.map((row) => drain(row.id)))
}

export async function issue(
  id: string,
  user: { id: string; sessionId: string } | null,
  token: string,
  relay = false,
) {
  const client = new Client({
    connectionString: process.env.STREAMER_ACCOUNTS_DATABASE_URL,
  })
  await client.connect()
  let committed = false
  try {
    await client.query('BEGIN')
    const {
      rows: [link],
    } = await client.query(
      'SELECT id,nonce,account_id,slot FROM ss_overlays WHERE id=$1 AND (slot=$2 OR slot ~ $3) AND nonce IS NOT NULL FOR UPDATE',
      [id, pilotSlot, widgetSlot.source],
    )
    if (
      !link ||
      (productionWidgets() && !link.slot.startsWith('html-')) ||
      (!user && link.slot !== pilotSlot) ||
      (user
        ? link.account_id !== user.id
        : !timingSafeEqual(Buffer.from(token), Buffer.from(secret(link))))
    )
      return reply(403)
    const {
      rows: [access],
    } = await client.query(
      productionWidgets()
        ? `SELECT EXISTS(SELECT FROM ss_overlay_revocations WHERE id=$2) AS pending,
        EXISTS(SELECT FROM ss_device_sessions WHERE id=$3 AND account_id=$1 AND expires_at>clock_timestamp()) AS session_active`
        : `SELECT a.*, EXISTS(SELECT FROM ss_overlay_revocations WHERE id=$2) AS pending,
        EXISTS(SELECT FROM ss_device_sessions WHERE id=$3 AND account_id=$1 AND expires_at>clock_timestamp()) AS session_active
        FROM ss_overlay_access a WHERE a.account_id=$1`,
      [link.account_id, id, user?.sessionId ?? null],
    )
    if (!productionWidgets() && !authorized(access)) {
      await client.query(
        "UPDATE ss_overlays SET nonce=NULL,room='[]',revision=revision+1,expires_at=NULL WHERE id=$1",
        [id],
      )
      await client.query('COMMIT')
      committed = true
      await drain(id)
      return reply(403)
    }
    if (user && !access.session_active) return reply(401)
    if (access.pending) return reply(503)
    const html = link.slot.startsWith('html-')
    const widget = html && relay ? 'relay' : 'widget'
    const response = await post(
      link.id,
      link.slot === pilotSlot ? (user ? 'publisher' : 'receiver') : widget,
      html,
    )
    if (response.status !== 200)
      return reply(response.status === 429 ? 429 : 503)
    const { ticket, expiresIn } = await response.json()
    if (
      typeof ticket !== 'string' ||
      !/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(ticket) ||
      expiresIn !== 60
    )
      return reply(503)
    await client.query('COMMIT')
    committed = true
    return reply(200, { ticket, expiresIn })
  } finally {
    try {
      if (!committed) await client.query('ROLLBACK')
    } finally {
      await client.end()
    }
  }
}
