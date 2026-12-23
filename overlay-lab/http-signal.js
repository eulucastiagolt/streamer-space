export function openHttpSignal(signal, request = fetch) {
  if (signal !== 'https://live.streamerspace.com.br/api/v1/overlays/signal')
    throw Error('Destino inválido')
  let auth,
    ticket,
    timer,
    busy = false,
    interval = 1000
  const frames = []
  const socket = {
    readyState: 0,
    send(data) {
      if (socket.readyState !== 1) return
      const frame = JSON.parse(data)
      if (frame.type === 'heartbeat') return
      if (frame.type === 'auth') {
        if (auth) return
        auth = frame
      } else frames.push(frame)
      schedule(30)
    },
    close() {
      finish(1000)
    },
  }
  function schedule(ms) {
    clearTimeout(timer)
    if (!busy && socket.readyState === 1) timer = setTimeout(poll, ms)
  }
  function post(batch, close = false) {
    return request(signal, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer ' + auth.token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        overlayId: auth.overlayId,
        role: auth.role,
        ticket,
        frames: batch,
        close,
      }),
      signal: AbortSignal.timeout(8000),
    })
  }
  function finish(code) {
    if (socket.readyState === 3) return
    socket.readyState = 3
    clearTimeout(timer)
    if (ticket && code === 1000) post([], true).catch(() => {})
    queueMicrotask(() => socket.onclose?.({ code }))
  }
  async function poll() {
    busy = true
    try {
      const batch = []
      while (frames.length && batch.length < 64) {
        if (new Blob([JSON.stringify([...batch, frames[0]])]).size > 31000) {
          if (!batch.length) return finish(1009)
          break
        }
        batch.push(frames.shift())
      }
      const response = await post(batch)
      if (!response.ok)
        return finish(
          { 400: 4002, 401: 4001, 403: 4003, 409: 4009, 413: 1009, 429: 4008 }[
            response.status
          ] || 4000,
        )
      const result = await response.json()
      ticket = result.ticket
      if (socket.readyState === 3) {
        post([], true).catch(() => {})
        return
      }
      let active = batch.length > 0
      for (const message of result.messages) {
        if (socket.readyState !== 1) return
        if (message.type !== 'lease') active = true
        socket.onmessage?.({ data: JSON.stringify(message) })
      }
      interval = active
        ? 750
        : Math.min(interval * 2, auth.role === 'publisher' ? 5000 : 15000)
    } catch {
      return finish(4000)
    } finally {
      busy = false
    }
    schedule(frames.length ? 30 : interval)
  }
  queueMicrotask(() => {
    if (socket.readyState !== 0) return
    socket.readyState = 1
    socket.onopen?.()
  })
  return socket
}
