window.publish = (
  signal,
  overlayId,
  token,
  visual = false,
  reusable = false,
) => {
  const ws = signal.startsWith('https:')
      ? openHttpSignal(signal)
      : new WebSocket(signal, token.ticket ? ['ss-v1', token.ticket] : []),
    peers = new Map(),
    streamId = crypto.randomUUID()
  let source,
    ticker,
    iceServers,
    seq = 0,
    rows = [],
    lease = Date.now()
  const send = (m) => ws.send(JSON.stringify(m))
  const snapshot = (c) =>
    c.send(JSON.stringify({ type: 'snapshot', streamId, seq, messages: rows }))
  function remove(id) {
    peers.get(id)?.p.close()
    peers.delete(id)
  }
  function close() {
    clearInterval(timer)
    for (const id of peers.keys()) remove(id)
    ws.close()
  }
  const timer = setInterval(() => {
    if (Date.now() - lease > 35000) return close()
    if (ws.readyState === 1) send({ type: 'heartbeat' })
  }, 5000)
  ws.onclose = close
  if (!token.ticket)
    ws.onopen = () =>
      send({ type: 'auth', role: 'publisher', overlayId, token })
  ws.onmessage = async ({ data }) => {
    const { type, peerId, sessionId, ...m } = JSON.parse(data)
    if (type === 'ready') {
      iceServers = m.iceServers
      if (reusable) send({ type: 'source' })
      return
    }
    if (visual && type === 'source') {
      source = m.source
      return
    }
    if (type === 'lease') {
      lease = Date.now()
      return
    }
    if (type === 'revoked') return close()
    if (type === 'peer') {
      const p = new RTCPeerConnection({ iceServers })
      const c = p.createDataChannel(
        visual === 'html'
          ? 'ss-html-v1'
          : visual === 'ticker'
            ? 'ss-ticker-v1'
            : visual
              ? 'ss-png-v1'
              : 'ss-overlay-v1',
      )
      peers.set(peerId, { p, c, sessionId, pending: [] })
      if (visual === 'html') c.onopen = () => window.startHtml(c)
      if (visual === 'ticker')
        c.onopen = () => {
          if (ticker) c.send(ticker)
        }
      if (!visual) c.onopen = () => snapshot(c)
      c.onmessage = (e) => {
        if (!visual && JSON.parse(e.data).type === 'resync') snapshot(c)
      }
      p.onicecandidate = ({ candidate }) => {
        if (candidate && peers.has(peerId))
          send({ type: 'ice-candidate', peerId, sessionId, candidate })
      }
      await p.setLocalDescription(await p.createOffer())
      if (peers.has(peerId))
        send({ type: 'offer', peerId, sessionId, sdp: p.localDescription.sdp })
      return
    }
    const peer = peers.get(peerId)
    if (!peer || peer.sessionId !== sessionId) return
    const { p, pending } = peer
    if (type === 'left') remove(peerId)
    if (type === 'answer') {
      await p.setRemoteDescription({ type, sdp: m.sdp })
      for (const c of pending) await p.addIceCandidate(c)
    }
    if (type === 'ice-candidate') {
      if (p.remoteDescription) await p.addIceCandidate(m.candidate)
      else pending.push(m.candidate)
    }
  }
  return {
    peers,
    get source() {
      return source
    },
    close,
    ticker(data) {
      if (visual !== 'ticker') return
      ticker = data
      for (const { c } of peers.values()) {
        if (c.readyState === 'open') c.send(data)
      }
    },
    frame(bytes) {
      if (!visual || bytes.length > 4194304) return
      for (const { c } of peers.values()) {
        if (c.readyState !== 'open' || c.bufferedAmount) continue
        for (let i = 0; i < bytes.length; i += 16384)
          c.send(bytes.subarray(i, i + 16384))
        c.send(new Uint8Array())
      }
    },
    deleteLast() {
      rows.pop()
      for (const { c } of peers.values())
        if (c.readyState === 'open') snapshot(c)
    },
    post(text, skip = false) {
      const message = {
        id: String(++seq),
        author: 'Teste',
        text,
        timestamp: Date.now(),
      }
      rows = [...rows, message].slice(-60)
      if (!skip)
        for (const { c } of peers.values())
          if (c.readyState === 'open')
            c.send(
              JSON.stringify({ type: 'chat.message', streamId, seq, message }),
            )
    },
  }
}
