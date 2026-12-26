import receiver from '../../../overlay-lab/receiver.js?raw'

export const prerender = true
export const GET = () =>
  new Response(receiver, {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
  })
