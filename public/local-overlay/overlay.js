import { mountLocalOverlay } from './loader.mjs'

const route = location.pathname.match(/^\/local\/([^/]+)\/?$/)
if (location.origin === 'https://live.streamerspace.com.br' && route && !location.search) {
  try {
    const dispose = mountLocalOverlay(document.getElementById('overlay'), route[1], location.hash.slice(1))
    window.addEventListener('pagehide', event => {
      if (!event.persisted) dispose()
    })
  } catch {
    document.getElementById('overlay').replaceChildren()
  }
}
