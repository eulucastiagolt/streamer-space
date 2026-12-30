import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { login, api } from './client.mjs'
const live = 'https://live.streamerspace.com.br'
const page = process.argv.includes('--receiver')
async function check() {
  const [a, b, other] = await Promise.all([login('0'), login('0'), login('1')])
  const slot = '/links/by-slot/chat-principal'
  const [first, second] = await Promise.all([
    api('PUT', slot, a),
    api('PUT', slot, b),
  ])
  assert.ok(
    [200, 201].includes(first.status) && [200, 201].includes(second.status),
  )
  const { id } = JSON.parse(first.body)
  assert.equal(JSON.parse(second.body).id, id)
  const path = '/api/v1/overlays/' + id
  const cred = '/links/' + id + '/credential'
  const publisher = (token) => api('POST', path + '/publisher', token)
  assert.equal((await api('GET', '/links', a)).status, 200)
  assert.ok(
    !JSON.parse((await api('GET', '/links', other)).body).some(
      (row) => row.id === id,
    ),
  )
  assert.equal((await publisher()).status, 401)
  assert.equal((await publisher(other)).status, 403)
  const rotated = await api('POST', cred, a)
  assert.equal(rotated.status, 200)
  const { url } = JSON.parse(rotated.body)
  assert.ok(
    url.startsWith(live + '/o/' + id + '#') &&
      /^[\w-]{43}$/.test(url.split('#')[1]),
  )
  const source = await api('GET', '/o/' + id)
  assert.equal(source.status, page ? 200 : 404)
  try {
    if (page) {
      const csp = source.headers['content-security-policy']
      assert.ok(
        csp.includes("default-src 'none'") &&
          csp.includes(live + path + '/receiver') &&
          csp.includes(
            'wss://streamer-space-signaling.lucas02007.workers.dev/rooms/' +
              id +
              '/signal',
          ),
      )
      const token = url.split('#')[1]
      for (const origin of [undefined, 'https://invalid.test', live]) {
        const response = await api('POST', path + '/receiver', token, origin)
        assert.equal(response.status, origin === live ? 200 : 403)
        if (origin === live)
          assert.equal(JSON.parse(response.body).expiresIn, 60)
      }
    } else {
      const grants = await Promise.all([publisher(a), publisher(b)])
      for (const grant of grants) {
        assert.equal(grant.status, 200)
        assert.equal(grant.headers['cache-control'], 'no-store')
        assert.equal(JSON.parse(grant.body).expiresIn, 60)
      }
      assert.ok(grants[0].body !== grants[1].body)
      const miss = '/api/v1/overlays/' + randomUUID() + '/publisher'
      for (let i = 0; i <= 60; i++)
        assert.equal((await api('POST', miss, a)).status, i === 60 ? 429 : 403)
    }
  } finally {
    assert.equal((await api('DELETE', cred, a)).status, 204)
    assert.equal((await publisher(b)).status, 403)
    assert.equal((await api('POST', cred, b)).status, 200)
  }
  console.log(
    page
      ? 'CSP, Origin, ticket de receptor e revogação OK'
      : 'Dispositivos, TLS, sessões concorrentes, links, publisher, 401/403/429 e revogação OK',
  )
}
check().catch((e) => {
  console.error(
    e.code || e.name,
    e.stack?.match(/check.mjs:\d+/)?.[0],
    typeof e.actual === 'number' ? e.actual : '',
  )
  process.exitCode = 1
})
