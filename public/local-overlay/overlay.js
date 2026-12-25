import { mountLocalOverlay } from './loader.mjs'

const route = location.pathname.match(/^\/local\/([^/]+)\/?$/)
// O LIVE Studio acrescenta winName antes do fragmento. Ignore o valor.
const validSearch = !location.search || /^\?winName=[^&]+$/.test(location.search)
if (location.origin === 'https://live.streamerspace.com.br' && route && validSearch) {
  try {
    const dispose = mountLocalOverlay(document.getElementById('overlay'), route[1], location.hash.slice(1))
    window.addEventListener('pagehide', event => {
      if (!event.persisted) dispose()
    })
  } catch {
    document.getElementById('overlay').replaceChildren()
  }
}
