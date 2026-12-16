import { neon } from '@neondatabase/serverless';
import { streamerIdentity } from './streamer-account.ts';

const base = 'https://texttospeech.googleapis.com/v1/';
const headers = { 'Cache-Control': 'no-store' };
const fail = (status: number) => new Response(null, { status, headers });

class ProviderError extends Error {}

// Never relay Google's raw error, which may contain credentials or project data.
async function providerError(response: Response) {
  const payload = await response.json().catch(() => null);
  const reason = payload?.error?.details?.find((entry: {reason?: string}) => entry?.reason)?.reason;
  const known = ['API_KEY_SERVICE_BLOCKED', 'API_KEY_INVALID', 'API_KEY_HTTP_REFERRER_BLOCKED',
    'API_KEY_IP_ADDRESS_BLOCKED', 'SERVICE_DISABLED', 'BILLING_DISABLED', 'CREDENTIALS_MISSING',
    'API_KEY_EXPIRED', 'ACCESS_TOKEN_TYPE_UNSUPPORTED', 'CONSUMER_INVALID'];
  return new ProviderError(known.includes(reason) ? reason : 'GOOGLE_HTTP_' + response.status);
}

// One shared row across users and function instances. Never refund uncertain requests.
const availableQuota = `month_start = date_trunc('month', now() AT TIME ZONE 'America/Los_Angeles')::date
    AND verified_until > now() + interval '15 seconds'
    AND month_start = date_trunc('month', (now() + interval '15 seconds') AT TIME ZONE 'America/Los_Angeles')::date
    AND NOT exhausted AND reserved + external_ceiling < 3800000`;
async function quotaAvailable(env: NodeJS.ProcessEnv, ready = false) {
  const sql = neon(env.STREAMER_ACCOUNTS_DATABASE_URL!);
  const rows = await sql.query('SELECT 1 FROM ss_tts_monthly WHERE ' + availableQuota + (ready ? ' AND female_ok AND male_ok' : ''));
  return rows.length > 0;
}

async function reserveTts(bytes: number, accountId: string, env: NodeJS.ProcessEnv) {
  const sql = neon(env.STREAMER_ACCOUNTS_DATABASE_URL!);
  const [, [row]] = await sql.transaction([
    sql`SELECT set_config('streamer.tts_account_id', ${accountId}, true)`,
    sql.query(`UPDATE ss_tts_monthly SET
      exhausted = reserved + external_ceiling + $1 >= 3800000,
      reserved = reserved + CASE WHEN reserved + external_ceiling + $1 <= 3800000 THEN $1 ELSE 0 END
      WHERE ${availableQuota} RETURNING month_start::text AS period, reserved + external_ceiling AS total, exhausted`, [bytes]),
  ]);
  if (!row || (row.exhausted && row.total < 3800000)) return null;
  return row;
}

async function voices(key: string) {
  const response = await fetch(base + 'voices', {
    headers: { 'X-Goog-Api-Key': key }, redirect: 'error', signal: AbortSignal.timeout(2500),
  });
  if (!response.ok) throw await providerError(response);
  const data = await response.json();
  return new Set<string>(data.voices.map((item: { name: string }) => item.name));
}

export async function ttsAvailable(env = process.env) {
  try {
    const key = env.STREAMER_SPACE_OFFICIAL_YOUTUBE_API_KEY?.trim();
    if (!key || !env.STREAMER_DEVICE_JWT_SECRET || !await quotaAvailable(env, true)) return false;
    const names = await voices(key);
    return names.has('pt-BR-Standard-A') && names.has('pt-BR-Standard-B');
  } catch {
    return false;
  }
}

export async function synthesize(request: Request, env = process.env) {
  try {
    const account = await streamerIdentity(request, env);
    if (!account) return fail(401);
    const body = await request.json().catch(() => null);
    const { text, voice, languageCode, rate } = body ?? {};
    const locale = typeof voice === 'string' && /^([a-z]{2,3}-[A-Z]{2})-Standard-[A-Z]$/.exec(voice)?.[1];
    if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 5000 ||
        !locale || languageCode !== locale ||
        !Number.isFinite(rate) || rate < 0.5 || rate > 2) return fail(400);
    const key = env.STREAMER_SPACE_OFFICIAL_YOUTUBE_API_KEY?.trim();
    if (!key) return Response.json({error:'TTS_UNCONFIGURED'}, {status:503, headers});
    if (!await quotaAvailable(env).catch(() => false)) return fail(429);
    if (!(await voices(key)).has(voice)) return fail(400);
    // UTF-8 bytes conservatively overestimate billable characters.
    const ticket = await reserveTts(Buffer.byteLength(text), account.id, env).catch(() => null);
    if (!ticket) return fail(429);
    if (account.expiresAt <= Date.now()) return fail(401);
    const response = await fetch(base + 'text:synthesize', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'X-Goog-Api-Key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: { text }, voice: { name: voice, languageCode },
        audioConfig: { audioEncoding: 'MP3', speakingRate: rate },
      }),
    });
    const sql = neon(env.STREAMER_ACCOUNTS_DATABASE_URL!);
    if (!response.ok) {
      await sql`UPDATE ss_tts_monthly SET female_ok=false, male_ok=false,
        exhausted=exhausted OR ${response.status === 429} WHERE month_start=${ticket.period}`;
      if (response.status === 429) return fail(429);
      throw await providerError(response);
    }
    const { audioContent } = await response.json();
    if (typeof audioContent !== 'string' || !audioContent) return fail(502);
    if (languageCode === 'pt-BR') {
      await sql`UPDATE ss_tts_monthly SET female_ok=female_ok OR ${voice === 'pt-BR-Standard-A'},
        male_ok=male_ok OR ${voice === 'pt-BR-Standard-B'} WHERE month_start=${ticket.period} AND NOT (female_ok AND male_ok)`;
    }
    return new Response(Buffer.from(audioContent, 'base64'), {
      headers: { ...headers, 'Content-Type': 'audio/mpeg' },
    });
  } catch (error) {
    if (error instanceof ProviderError) return Response.json({error:error.message}, {status:502, headers});
    return fail(503);
  }
}
