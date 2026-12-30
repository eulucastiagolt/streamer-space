import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { login, api } from './client.mjs'

const sql = (statement) =>
  execFileSync(
    'docker',
    [
      'compose',
      'exec',
      '-T',
      'db',
      'psql',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'postgres',
      '-d',
      'pilot',
      '-At',
    ],
    { input: statement, encoding: 'utf8' },
  ).trim()

const token = await login('1')
const result = await api('PUT', '/links/by-slot/chat-principal', token)
assert.ok([200, 201].includes(result.status))
const { id } = JSON.parse(result.body)
assert.ok(/^[a-f0-9-]{36}$/.test(id))
const owner = "SELECT id FROM streamer_accounts WHERE display_name='Piloto B'"
const link = "id='" + id + "' AND account_id IN (" + owner + ')'
const path = '/api/v1/overlays/' + id + '/publisher'
const credential = '/links/' + id + '/credential'
assert.equal((await api('POST', credential, token)).status, 200)
try {
  assert.equal(
    sql(
      'INSERT INTO ss_overlay_revocations(id) SELECT id FROM ss_overlays WHERE ' +
        link,
    ),
    'INSERT 0 1',
  )
  assert.equal((await api('POST', path, token)).status, 503)
  assert.equal((await api('POST', credential, token)).status, 200)
  assert.equal((await api('POST', path, token)).status, 200)
} finally {
  assert.equal((await api('DELETE', credential, token)).status, 204)
}
console.log('Fila de revogação, 503 e recuperação confirmados na conta B')
