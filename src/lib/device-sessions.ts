import { createHash } from 'node:crypto';
import { neon } from '@neondatabase/serverless';

export const deviceHash = (value: string) => createHash('sha256').update(value).digest('hex');
export const deviceDb = (env = process.env) => neon(env.STREAMER_ACCOUNTS_DATABASE_URL!);

export async function findDeviceSession(token: unknown) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const sql = deviceDb();
  const [session] = await sql`
    WITH active AS (
      SELECT id, account_id FROM ss_device_sessions
      WHERE refresh_hash=${deviceHash(token)} AND expires_at>now()
    ), activity AS (
      UPDATE ss_device_sessions SET last_seen_at=now()
      WHERE id IN (SELECT id FROM active) AND expires_at>now()
        AND (last_seen_at IS NULL OR last_seen_at<=now()-interval '1 minute')
    )
    SELECT id, account_id FROM active`;
  return session ?? null;
}

export async function activeDeviceSession(accountId: string, id: string, env: NodeJS.ProcessEnv) {
  const sql = deviceDb(env);
  const [session] = await sql`
    WITH active AS (
      SELECT id FROM ss_device_sessions
      WHERE id=${id} AND account_id=${accountId} AND expires_at>now()
    ), activity AS (
      UPDATE ss_device_sessions SET last_seen_at=now()
      WHERE id IN (SELECT id FROM active) AND expires_at>now()
        AND (last_seen_at IS NULL OR last_seen_at<=now()-interval '1 minute')
    )
    SELECT 1 FROM active`;
  return !!session;
}

export async function listDeviceSessions(accountId: string) {
  const sql = deviceDb();
  return sql`SELECT id, device_name, created_at, expires_at, last_seen_at FROM ss_device_sessions
    WHERE account_id=${accountId} AND expires_at>now()
    ORDER BY created_at DESC, id`;
}

export async function revokeDeviceSession(accountId: string, id: unknown) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return false;
  const sql = deviceDb();
  const [session] = await sql`DELETE FROM ss_device_sessions
    WHERE id=${id} AND account_id=${accountId} RETURNING id`;
  return !!session;
}

export async function deviceAttemptAllowed(bucket: string, limit: number) {
  const sql = deviceDb();
  const [row] = await sql`
    INSERT INTO ss_device_limits AS l VALUES (${deviceHash(bucket)}, 1, now() + interval '1 minute')
    ON CONFLICT (bucket) DO UPDATE SET
      attempts = CASE WHEN l.resets_at <= now() THEN 1 ELSE l.attempts + 1 END,
      resets_at = CASE WHEN l.resets_at <= now() THEN excluded.resets_at ELSE l.resets_at END
    WHERE l.resets_at <= now() OR l.attempts < ${limit}
    RETURNING attempts`;
  return !!row;
}

export async function revokeAllDeviceSessions(accountId: string) {
  const sql = deviceDb();
  const [, revoked] = await sql.transaction([
    sql`UPDATE ss_device_codes SET state='used', account_id=NULL, device_name=NULL
      WHERE account_id=${accountId} AND state='approved'`,
    sql`DELETE FROM ss_device_sessions WHERE account_id=${accountId} RETURNING id`,
  ]);
  return revoked.map(row => row.id as string);
}
