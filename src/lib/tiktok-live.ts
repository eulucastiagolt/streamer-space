import { deviceDb } from './device-sessions.ts';

function state(row?: Record<string, unknown>) {
  return { username: row?.username ?? null, revision: Number(row?.revision ?? 0),
    nextChangeAt: row?.deadline ? Number(row.deadline) : null };
}

export async function readLive(id: string) {
  const [row] = await deviceDb()`SELECT username, revision,
    CASE WHEN next_change_at > extract(epoch FROM now()) THEN next_change_at END deadline
    FROM ss_tiktok_live WHERE account_id=${id}`;
  return state(row);
}

export async function changeLive(id: string, input: unknown, revision: unknown,
  plan: 'free' | 'pro' | null, clock?: number, confirmEarningsReset = false) {
  const username = typeof input === 'string' ? input.trim().replace(/^@/, '') : '';
  if (!/^[\w.-]{1,64}$/.test(username) || !/[a-z0-9_]/i.test(username) ||
      typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0)
    return { status: 422, body: { error: { code: 'invalid_tiktok_live' } } };
  if (!plan) throw Error('Plano indisponível');
  const target = username.toLowerCase();
  const sql = deviceDb();
  // Acquire the account lock before reading the clock and checking the revision.
  const [, , [row]] = await sql.transaction([
    sql`INSERT INTO ss_tiktok_live(account_id) VALUES (${id}) ON CONFLICT DO NOTHING`,
    sql`SELECT revision FROM ss_tiktok_live WHERE account_id=${id} FOR UPDATE`,
    sql`WITH current AS MATERIALIZED (
      SELECT *, coalesce(${clock ?? null}::bigint, floor(extract(epoch FROM statement_timestamp()))::bigint) AS ts
      FROM ss_tiktok_live WHERE account_id=${id}
    ), decision AS (
      SELECT *, CASE WHEN username=${target} THEN 200
        WHEN revision<>${revision}::bigint THEN 409
        WHEN username IS NOT NULL AND ${confirmEarningsReset !== true} THEN 409
        WHEN ${plan === 'free'} AND next_change_at>ts THEN 429 ELSE 0 END outcome FROM current
    ), changed AS (
      UPDATE ss_tiktok_live t SET username=${target}, revision=d.revision+1,
        next_change_at=CASE WHEN d.username IS NOT NULL AND ${plan === 'free'} THEN d.ts+2592000 ELSE d.next_change_at END
      FROM decision d WHERE t.account_id=d.account_id AND d.outcome=0
      RETURNING t.username,t.revision,t.next_change_at,d.ts,d.username AS previous,t.account_id
    ), cleared AS (
      DELETE FROM ss_tiktok_earnings e USING changed c
      WHERE c.previous IS NOT NULL AND e.account_id=c.account_id
    )
    SELECT username, revision, CASE WHEN next_change_at>ts THEN next_change_at END deadline, 200 status FROM changed
    UNION ALL SELECT username, revision, CASE WHEN next_change_at>ts THEN next_change_at END, outcome FROM decision WHERE outcome<>0`,
  ]);
  return { status: Number(row.status), body: state(row) };
}
