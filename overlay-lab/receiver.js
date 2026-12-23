const signal = document.querySelector('script[data-signal]').dataset.signal
const overlayId = location.pathname.split('/')[2]
const token = location.hash.slice(1)
const root = document.querySelector('main')
let delay = 500,
  historyRows = [],
  frame
function display(rows) {
  historyRows = rows.slice(-60)
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = null
    root.replaceChildren(
      ...historyRows.map(({ author, text }) => {
        const line = document.createElement('div')
        line.textContent = author + ': ' + text
        return line
      }),
    )
  })
}
function chat(channel) {
  let stream,
    seq,
    waiting = false
  channel.onmessage = ({ data }) => {
    try {
      const m = JSON.parse(data)
      if (
        typeof m.streamId !== 'string' ||
        !m.streamId ||
        !Number.isSafeInteger(m.seq) ||
        m.seq < 0
      )
        throw Error()
      if (m.type === 'chat.message') {
        if (waiting || (m.streamId === stream && m.seq <= seq)) return
        if (stream !== m.streamId || m.seq !== seq + 1) {
          waiting = true
          channel.send(JSON.stringify({ type: 'resync' }))
          return
        }
      } else if (
        m.type !== 'snapshot' ||
        (m.streamId === stream && m.seq < seq)
      )
        return
      const rows =
        m.type === 'snapshot' ? m.messages : [...historyRows, m.message]
      if (!Array.isArray(rows) || rows.length > 61) throw Error()
      const unique = new Map()
      for (const row of rows) {
        if (
          typeof row.id !== 'string' ||
          typeof row.author !== 'string' ||
          typeof row.text !== 'string' ||
          !Number.isSafeInteger(row.timestamp)
        )
          throw Error()
        unique.set(row.id, row)
      }
      display([...unique.values()])
      stream = m.streamId
      seq = m.seq
      waiting = false
      delay = 500
    } catch {
      channel.close()
    }
  }
}
function connect() {
  const ws = signal.startsWith('https:')
    ? openHttpSignal(signal, (url, options) =>
        fetch(url, { ...options, keepalive: true }),
      )
    : new WebSocket(signal)
  let pc,
    session,
    iceServers,
    timeout,
    lease = Date.now(),
    done = false
  function clear() {
    clearTimeout(timeout)
    if (session?.channel) session.channel.onmessage = null
    session = null
    pc?.close()
    pc = null
    display([])
  }
  const leave = () => retry(true)
  addEventListener('pagehide', leave, { once: true })
  function retry(permanent = false) {
    if (done) return
    done = true
    removeEventListener('pagehide', leave)
    clearInterval(timer)
    clear()
    ws.close()
    if (!permanent) {
      setTimeout(connect, delay)
      delay = Math.min(delay * 2, 15000)
    }
  }
  const send = (m) => ws.send(JSON.stringify(m))
  const timer = setInterval(() => {
    if (Date.now() - lease > 35000) return retry()
    if (ws.readyState === 1) send({ type: 'heartbeat' })
  }, 5000)
  ws.onopen = () => send({ type: 'auth', role: 'receiver', overlayId, token })
  ws.onclose = (e) => retry([4001, 4003].includes(e.code))
  ws.onmessage = async ({ data }) => {
    if (done) return
    const m = JSON.parse(data)
    if (m.type === 'ready') {
      iceServers = m.iceServers
      return
    }
    if (m.type === 'lease') {
      lease = Date.now()
      return
    }
    if (m.type === 'revoked') return retry(true)
    if (m.type === 'peer') {
      clear()
      const { peerId, sessionId } = m
      const pending = []
      const p = (pc = new RTCPeerConnection({ iceServers }))
      session = { sessionId, pending }
      timeout = setTimeout(() => retry(), 25000)
      p.onicecandidate = ({ candidate }) => {
        if (p === pc && candidate)
          send({ type: 'ice-candidate', peerId, sessionId, candidate })
      }
      p.onconnectionstatechange = () => {
        if (p === pc && p.connectionState === 'failed') retry()
      }
      p.ondatachannel = ({ channel: c }) => {
        if (
          p !== pc ||
          c.label !== 'ss-overlay-v1' ||
          !c.ordered ||
          c.maxRetransmits != null ||
          c.maxPacketLifeTime != null ||
          session.channel
        )
          return c.close()
        session.channel = c
        clearTimeout(timeout)
        c.onclose = () => {
          if (p === pc) retry()
        }
        chat(c)
      }
      return
    }
    if (!session || session.sessionId !== m.sessionId) return
    const p = pc,
      s = session
    try {
      if (m.type === 'left') return clear()
      if (m.type === 'ice-candidate') {
        if (!p.remoteDescription) s.pending.push(m.candidate)
        else await p.addIceCandidate(m.candidate)
      }
      if (m.type === 'offer') {
        await p.setRemoteDescription({ type: 'offer', sdp: m.sdp })
        for (const c of s.pending) await p.addIceCandidate(c)
        await p.setLocalDescription(await p.createAnswer())
        if (p === pc)
          send({
            type: 'answer',
            peerId: m.peerId,
            sessionId: m.sessionId,
            sdp: p.localDescription.sdp,
          })
      }
    } catch {
      if (p === pc) retry()
    }
  }
}
if (/^[\w-]{43}$/.test(token)) connect()
