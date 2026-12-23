import type { APIRoute } from 'astro'
import { enabled, live } from '../../lib/overlay-api.ts'
import transport from '../../../overlay-lab/http-signal.js?raw'
import receiver from '../../../overlay-lab/receiver.js?raw'
import { randomBytes } from 'node:crypto'
export const prerender = false
export const GET: APIRoute = ({ url, params }) => {
  const signal = live + '/api/v1/overlays/signal'
  if (!enabled(url) || !/^[a-f0-9-]{36}$/.test(params.id || ''))
    return new Response(null, { status: 404 })
  const nonce = randomBytes(18).toString('base64')
  return new Response(
    `<!doctype html><meta charset="utf-8"><style nonce="${nonce}">body{margin:0;overflow:hidden;color:white;font:bold 24px sans-serif;text-shadow:1px 1px 3px black}main{position:absolute;bottom:0;width:100%;overflow-wrap:anywhere}</style><main></main><script type="module" nonce="${nonce}" data-signal="${signal}">${transport}\n${receiver}</script>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src ${signal}; base-uri 'none'`,
      },
    },
  )
}
