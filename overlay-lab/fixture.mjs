import { PGlite } from '@electric-sql/pglite'
import { neonConfig } from '@neondatabase/serverless'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { issueDesktopToken, signingKey } from '../src/lib/desktop-jwt.ts'

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('?raw')) return next(url, context)
    return {
      shortCircuit: true,
      format: 'module',
      source:
        'export default ' + JSON.stringify(readFileSync(new URL(url), 'utf8')),
    }
  },
})
export async function fixture(t) {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(
    'CREATE TABLE streamer_accounts(id text PRIMARY KEY); CREATE TABLE ss_device_sessions(id uuid PRIMARY KEY,account_id text,expires_at timestamptz,last_seen_at timestamptz)',
  )
  const migration = readFileSync('../db/migrations/037-overlays.sql', 'utf8')
  await db.exec(migration)
  await db.exec(migration)
  Object.assign(process.env, {
    OVERLAY_WORKER: 'off',
    OVERLAY_KEY: 'f'.repeat(64),
    STREAMER_DEVICE_JWT_SECRET: 'e'.repeat(64),
    STREAMER_ACCOUNTS_DATABASE_URL: 'postgres://test:test@db.invalid/db',
    OVERLAY_HTTPS: 'true',
  })
  neonConfig.fetchFunction = async (_, options) => {
    const { query, params } = JSON.parse(options.body)
    const result = await db.query(query, params, { rowMode: 'array' })
    return Response.json({
      ...result,
      rows: result.rows.map((row) =>
        row.map((v) =>
          v === null
            ? null
            : typeof v === 'object'
              ? JSON.stringify(v)
              : String(v),
        ),
      ),
    })
  }
  async function login(letter, account = letter.repeat(64)) {
    const sid = randomUUID()
    await db.query(
      'INSERT INTO streamer_accounts VALUES($1) ON CONFLICT DO NOTHING',
      [account],
    )
    await db.query(
      "INSERT INTO ss_device_sessions VALUES($1,$2,now()+interval '1 hour')",
      [sid, account],
    )
    return issueDesktopToken(account, signingKey(), sid)
  }
  return { db, login }
}
