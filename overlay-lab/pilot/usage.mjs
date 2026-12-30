import { readFileSync } from 'node:fs'
const key = readFileSync(
  new URL('.env.pilot/html-issuer', import.meta.url),
  'utf8',
).trim()
const response = await fetch(
  'https://streamer-space-html-pilot.lucas02007.workers.dev/rooms/00000000-0000-4000-8000-000000000000/usage',
  {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key },
    redirect: 'error',
  },
)
if (!response.ok) throw Error(String(response.status))
const { day, sessions, reservedFrames, frames, seconds } = await response.json()
console.log({ day, sessions, reservedFrames, frames, seconds })
