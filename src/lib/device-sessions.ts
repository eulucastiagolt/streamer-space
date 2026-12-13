import { createHash } from 'node:crypto';
import { neon } from '@neondatabase/serverless';

export const deviceHash = (value: string) => createHash('sha256').update(value).digest('hex');
export const deviceDb = (env = process.env) => neon(env.STREAMER_ACCOUNTS_DATABASE_URL!);

export async function findDeviceSession(token: unknown) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const sql = deviceDb();
  const [session] = await sql`SELECT id, account_id FROM ss_device_sessions
    WHERE refresh_hash=${deviceHash(token)} AND expires_at>now()`;
  return session ?? null;
}

export async function activeDeviceSession(accountId: string, id: string, env: NodeJS.ProcessEnv) {
  const sql = deviceDb(env);
  const [session] = await sql`SELECT 1 FROM ss_device_sessions
    WHERE id=${id} AND account_id=${accountId} AND expires_at>now()`;
  return !!session;
}

export async function listDeviceSessions(accountId: string) {
  const sql = deviceDb();
  return sql`SELECT id, created_at, expires_at FROM ss_device_sessions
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
