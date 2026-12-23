import { connectLocalChat } from './receiver.js'

const root = document.querySelector('main')
const messages = new Map()
let frame, stop

function render() {
  frame = undefined
  const rows = []
  for (const { author, text } of messages.values()) {
    const row = document.createElement('div')
    const name = document.createElement('strong')
    name.textContent = author + ': '
    row.append(name, text)
    rows.push(row)
  }
  root.replaceChildren(...rows)
}

function clear() {
  messages.clear()
  cancelAnimationFrame(frame)
  frame = undefined
  root.replaceChildren()
}

function add(message) {
  if (typeof message?.id !== 'string' || typeof message.author !== 'string' ||
      typeof message.text !== 'string' || messages.has(message.id)) return
  messages.set(message.id, message)
  if (messages.size > 60) messages.delete(messages.keys().next().value)
}

function receive(packet) {
  switch (packet.type) {
    case 'snapshot':
      messages.clear()
      for (const message of packet.messages.slice(-60)) add(message)
      break
    case 'chat.message':
      add(packet.message)
      break
    case 'chat.message.deleted':
      messages.delete(packet.id)
      break
    default:
      return
  }
  frame ??= requestAnimationFrame(render)
}

function start() {
  const id = /^\/o\/([^/]+)\/?$/.exec(location.pathname)?.[1]
  const secret = location.hash.slice(1)
  if (!id || !secret || location.search || stop) return
  stop = connectLocalChat({ id, secret, receive, status(state) {
    if (state !== 'connected') clear()
  } })
}

function close() {
  stop?.()
  stop = undefined
  clear()
}

window.addEventListener('pagehide', close)
window.addEventListener('pageshow', start)
window.addEventListener('hashchange', () => {
  close()
  start()
})
start()
