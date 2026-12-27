const encoder = new TextEncoder()
export const frameLimit = 10000
const limit = 256 * 1024
const fromReader = new Set([
  'subscribe',
  'unsubscribe',
  'request',
  'cancel',
  'stored',
  'ready',
])
const fromDesktop = new Set(['mount', 'event', 'response', 'part', 'asset'])
export const transport = 'ss-html-ws-v1'

export function envelopes(data, peer) {
  if (typeof data !== 'string' || data.length > (peer ? limit : 64 * limit))
    throw Error()
  const msg = JSON.parse(data)
  const items = peer
    ? [{ type: 'data', peer, data }]
    : msg.type === 'batch'
      ? msg.items
      : [msg]
  if (!Array.isArray(items) || !items.length || items.length > 64) throw Error()
  for (const item of items) {
    if (
      typeof item.peer !== 'string' ||
      !/^[\w-]{1,64}$/.test(item.peer) ||
      encoder.encode(JSON.stringify(item)).length > limit
    )
      throw Error()
    if (!peer && item.type === 'close' && msg.type !== 'batch') continue
    if (
      item.type !== 'data' ||
      typeof item.data !== 'string' ||
      !(peer ? fromReader : fromDesktop).has(JSON.parse(item.data)?.type)
    )
      throw Error()
  }
  return items
}

export function relay(ws, state, data, sockets) {
  const publisher = state.role === 'publisher'
  const now = Date.now()
  if (now >= state.expires) return ws.close(4001)
  if (now - state.since >= 1000)
    Object.assign(state, { since: now, count: 0, bytes: 0 })
  if (
    typeof data !== 'string' ||
    data.length > 64 * limit ||
    ++state.count > 512 ||
    (state.bytes += encoder.encode(data).length) > 16 * 1024 * 1024
  )
    return ws.close(4002)
  if (++state.frames > frameLimit) return ws.close(4001)
  ws.serializeAttachment(state)
  let items
  try {
    items = envelopes(data, publisher ? null : state.peerId)
  } catch {
    return ws.close(4002)
  }
  const peers = new Map()
  for (const other of sockets) {
    const dest = other.deserializeAttachment()
    if (!dest.relay || dest.expires <= now) continue
    if (publisher && dest.sourceOwner === state.peerId)
      peers.set(dest.peerId, other)
    if (!publisher && dest.peerId === state.sourceOwner)
      return other.send(JSON.stringify(items[0]))
  }
  if (!publisher) return ws.close(4001)
  for (const item of items) {
    const target = peers.get(item.peer)
    if (!target || target.readyState !== 1) continue
    if (item.type === 'close') target.close(4001)
    else target.send(item.data)
  }
}
