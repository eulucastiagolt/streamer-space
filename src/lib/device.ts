import { randomBytes, randomUUID } from 'node:crypto';
import { validUserCode } from './device-user-code.ts';
import { issueDesktopToken, signingKey } from './desktop-jwt.ts';
import { deviceDb as db, deviceHash as hash, findDeviceSession } from './device-sessions.ts';

const expiresIn = 600;
const interval = 5;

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

export async function startDevice(ip: string, deviceName: string | null = null) {
  signingKey();
  if (!await allowed('start:'+ip, 20)) return reply(429);
  const sql = db();
  const deviceCode = randomBytes(32).toString('base64url');
  const code = randomBytes(5).toString('hex').toUpperCase();
  const userCode = code.slice(0,5) + '-' + code.slice(5);
  await sql.transaction([
    sql`DELETE FROM ss_device_codes WHERE expires_at <= now()`,
    sql`DELETE FROM ss_device_limits WHERE resets_at <= now()`,
    sql`DELETE FROM ss_device_sessions WHERE expires_at <= now()`,
    sql`INSERT INTO ss_device_codes(device_hash,user_hash,expires_at,device_name)
        VALUES (${hash(deviceCode)},${hash(code)},now()+make_interval(secs => ${expiresIn}),${deviceName})`,
  ]);
  return reply(200, { deviceCode, userCode, expiresIn, interval });
}

export async function pendingDevice(account: string, input: string) {
  if (!validUserCode(input)) return { status: 410 } as const;
  if (!await allowed('preview:'+account, 30)) return { status: 429 } as const;
  const sql = db();
  const [device] = await sql`SELECT device_name FROM ss_device_codes
    WHERE user_hash=${hash(input.toUpperCase().replace('-', ''))}
      AND state='pending' AND expires_at>now()`;
  return device ? { status: 200, name: device.device_name as string | null } as const : { status: 410 } as const;
}

export async function decideDevice(ip: string, account: string, input: string, approve: boolean) {
  if (!await allowed('account:'+account, 6) || !await allowed('confirm:'+ip, 30)) return 429;
  const code = input.trim().toUpperCase();
  if (!validUserCode(code)) return 410;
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
  const refreshToken = randomBytes(32).toString('base64url');
  const sessionId = randomUUID();
  const [row] = await sql`
    WITH locked AS (
      SELECT device_hash,state,account_id,next_poll,expires_at,device_name FROM ss_device_codes
      WHERE device_hash=${hash(code)} FOR UPDATE
    ), consumed AS (
      UPDATE ss_device_codes d SET
        next_poll=clock_timestamp()+make_interval(secs => ${interval}),
        state=CASE WHEN l.state='pending' THEN 'pending' ELSE 'used' END,
        account_id=NULL,
        device_name=CASE WHEN l.state='pending' THEN l.device_name ELSE NULL END
      FROM locked l WHERE d.device_hash=l.device_hash AND l.state!='used'
        AND l.expires_at>clock_timestamp() AND l.next_poll<=clock_timestamp()
      RETURNING l.state,l.account_id,l.device_name
    ), session AS (
      INSERT INTO ss_device_sessions(id,account_id,refresh_hash,device_name,last_seen_at)
      SELECT ${sessionId},account_id,${hash(refreshToken)},device_name,now() FROM consumed WHERE state='approved'
      RETURNING id
    )
    SELECT consumed.state,consumed.account_id,session.id FROM consumed LEFT JOIN session ON true`;
  if (!row) {
    const [live] = await sql`SELECT 1 FROM ss_device_codes WHERE device_hash=${hash(code)}
      AND expires_at>now() AND state!='used'`;
    return reply(live ? 429 : 410);
  }
  if (row.state === 'pending') return reply(202);
  if (row.state === 'denied') return reply(403);
  return reply(200, { accessToken: await issueDesktopToken(row.account_id, key, row.id), refreshToken });
}

export async function refreshDevice(token: unknown) {
  const session = await findDeviceSession(token);
  if (!session) return reply(401);
  return reply(200, { accessToken: await issueDesktopToken(session.account_id, signingKey(), session.id) });
}
