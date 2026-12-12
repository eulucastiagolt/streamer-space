import { createHash, randomBytes } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { issueDesktopToken, signingKey } from './desktop-jwt.ts';

const expiresIn = 600;
const interval = 5;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const db = () => neon(process.env.STREAMER_ACCOUNTS_DATABASE_URL!);

export function reply(status: number, body: object = {}) {
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  if (status === 429 || status === 503) headers.set('Retry-After', String(interval));
  return Response.json(body, { status, headers });
}

async function allowed(bucket: string, limit: number) {
  const sql = db();
  const [row] = await sql`
    INSERT INTO ss_device_limits AS l VALUES (${hash(bucket)}, 1, now() + interval '1 minute')
    ON CONFLICT (bucket) DO UPDATE SET
      attempts = CASE WHEN l.resets_at <= now() THEN 1 ELSE l.attempts + 1 END,
      resets_at = CASE WHEN l.resets_at <= now() THEN excluded.resets_at ELSE l.resets_at END
    WHERE l.resets_at <= now() OR l.attempts < ${limit}
    RETURNING attempts`;
  return !!row;
}

export async function startDevice(ip: string) {
  signingKey();
  if (!await allowed('start:'+ip, 20)) return reply(429);
  const sql = db();
  const deviceCode = randomBytes(32).toString('base64url');
  const code = randomBytes(5).toString('hex').toUpperCase();
  const userCode = code.slice(0,5) + '-' + code.slice(5);
  await sql.transaction([
    sql`DELETE FROM ss_device_codes WHERE expires_at <= now()`,
    sql`DELETE FROM ss_device_limits WHERE resets_at <= now()`,
    sql`INSERT INTO ss_device_codes(device_hash,user_hash,expires_at)
        VALUES (${hash(deviceCode)},${hash(code)},now()+make_interval(secs => ${expiresIn}))`,
  ]);
  return reply(200, { deviceCode, userCode, expiresIn, interval });
}

export async function decideDevice(ip: string, account: string, input: string, approve: boolean) {
  if (!await allowed('account:'+account, 6) || !await allowed('confirm:'+ip, 30)) return 429;
  const code = input.trim().toUpperCase();
  if (!/^[A-F0-9]{5}-?[A-F0-9]{5}$/.test(code)) return 410;
  const sql = db();
  const [row] = await sql`
    UPDATE ss_device_codes SET state=${approve ? 'approved' : 'denied'},
      account_id=${approve ? account : null}
    WHERE user_hash=${hash(code.replace('-', ''))} AND state='pending' AND expires_at>clock_timestamp()
    RETURNING state`;
  return row ? 200 : 410;
}

export async function pollDevice(ip: string, code: unknown) {
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(code)) return reply(400);
  const key = signingKey();
  if (!await allowed('poll:'+ip, 240)) return reply(429);
  const sql = db();
  // Lock before evaluating the state. Only the winning poll can see the approved ID.
  const [row] = await sql`
    WITH locked AS (
      SELECT device_hash,state,account_id,next_poll,expires_at FROM ss_device_codes
      WHERE device_hash=${hash(code)} FOR UPDATE
    )
    UPDATE ss_device_codes d SET
      next_poll=clock_timestamp()+make_interval(secs => ${interval}),
      state=CASE WHEN l.state='pending' THEN 'pending' ELSE 'used' END,
      account_id=NULL
    FROM locked l WHERE d.device_hash=l.device_hash AND l.state!='used'
      AND l.expires_at>clock_timestamp() AND l.next_poll<=clock_timestamp()
    RETURNING l.state,l.account_id`;
  if (!row) {
    const [live] = await sql`SELECT 1 FROM ss_device_codes WHERE device_hash=${hash(code)}
      AND expires_at>now() AND state!='used'`;
    return reply(live ? 429 : 410);
  }
  if (row.state === 'pending') return reply(202);
  if (row.state === 'denied') return reply(403);
  return reply(200, { accessToken: await issueDesktopToken(row.account_id, key) });
}
