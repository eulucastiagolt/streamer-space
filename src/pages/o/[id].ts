import type { APIRoute } from 'astro'
import { randomBytes } from 'node:crypto'
import { enabled } from '../../lib/overlay-api.ts'
import { canonical, staging, worker } from '../../lib/overlay-worker.ts'
import receiver from '../../../overlay-lab/receiver.js?raw'

export const prerender = false
export const GET: APIRoute = ({ url, params }) => {
  const id = params.id || ''
  if (
    !staging() ||
    !enabled(url) ||
    url.search ||
    !canonical.test(id) ||
    url.pathname !== '/o/' + id
  )
    return new Response(null, {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    })
  const signal = worker.replace('https:', 'wss:') + '/rooms/' + id + '/signal'
  const ticket = url.origin + '/api/v1/overlays/' + id + '/receiver'
  const nonce = randomBytes(18).toString('base64')
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>Chat WebRTC · Conectando</title><style nonce="${nonce}">body{margin:0;overflow:hidden;color:white;font:bold 24px sans-serif;text-shadow:1px 1px 3px black}main{position:absolute;bottom:0;width:100%;overflow-wrap:anywhere}</style><main role="log" aria-label="Chat da transmissão"></main><script type="module" nonce="${nonce}" data-signal="${signal}" data-ticket="${ticket}">${receiver}</script>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src ${signal} ${ticket}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      },
    },
  )
}
