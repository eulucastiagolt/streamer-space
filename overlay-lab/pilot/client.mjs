import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import https from 'node:https'
const live = 'https://live.streamerspace.com.br'
const local = 'http://127.0.0.1:14321'
const ca = readFileSync(new URL('.env.pilot/ca.pem', import.meta.url))
const agent = new https.Agent({
  ca,
  lookup: (_host, _opts, done) => done(null, '127.0.0.1', 4),
  family: 4,
})

export async function login(account) {
  const call = async (path, body) => {
    const response = await fetch(local + '/api/v1/account/device/' + path, {
      method: 'POST',
      body: JSON.stringify(body),
      redirect: 'error',
    })
    assert.equal(response.status, 200, path + ' ' + response.status)
    return response.json()
  }
  const { deviceCode, userCode } = await call('start', {})
  const confirm = await fetch(local + '/conta/desktop/', {
    method: 'POST',
    headers: { origin: local },
    body: new URLSearchParams({ account, code: userCode }),
    redirect: 'error',
  })
  assert.equal(confirm.status, 200)
  const { refreshToken } = await call('token', { deviceCode })
  const { accessToken } = await call('refresh', { refreshToken })
  const me = await fetch(local + '/api/v1/account/me', {
    headers: { authorization: 'Bearer ' + accessToken },
    redirect: 'error',
  })
  assert.equal(me.status, 200)
  return accessToken
}
export function api(method, path, token, origin, transport) {
  const headers = {}
  if (token) headers.authorization = 'Bearer ' + token
  if (origin) headers.origin = origin
  if (transport) headers['X-Overlay-Transport'] = transport
  return new Promise((resolve, reject) => {
    const req = https.request(
      live + path,
      { agent, method, headers },
      (res) => {
        let body = ''
        res.on('data', (data) => (body += data))
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body }),
        )
      },
    )
    req.on('error', reject)
    req.setTimeout(9000, () => req.destroy(Error('timeout')))
    req.end()
  })
}
