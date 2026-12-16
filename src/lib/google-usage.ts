import { neon } from '@neondatabase/serverless';

export async function ttsUsage() {
  const sql = neon(process.env.STREAMER_ACCOUNTS_DATABASE_URL!);
  const rows = await sql`WITH calendar AS (
    SELECT date_trunc('month', now() AT TIME ZONE 'America/Los_Angeles')::date AS month
  )
  SELECT month_start::text AS period, month_start = month AS current_period,
    reserved, external_ceiling, exhausted,
    verified_until, verified_until > now()+interval '15 seconds' AND
      month_start=date_trunc('month',(now()+interval '15 seconds') AT TIME ZONE 'America/Los_Angeles')::date AS valid,
    female_ok AND male_ok AS tested FROM ss_tts_monthly
    CROSS JOIN calendar WHERE month_start BETWEEN month - interval '5 months' AND month
    ORDER BY month_start DESC`;
  const row = rows.find((entry) => entry.current_period);
  const budget = row ? Math.max(0, 3800000 - row.external_ceiling) : 0;
  return {
    current: row ? {
      ...row,
      budget,
      remaining: row.exhausted || !row.valid ? 0 : Math.max(0, budget - row.reserved),
    } : null,
    history: rows.map((entry) => ({ period: String(entry.period), used: Number(entry.reserved) })),
  };
}

export function quotaLevel(used: number, limit: number) {
  if (limit <= 0 || used >= limit) return 'limit';
  if (used >= limit * 0.95) return 'critical';
  if (used >= limit * 0.8) return 'warning';
  return 'ok';
}

export function youtubeEstimate(videos:number, streams:number, limit=10000) {
  const used=videos+5*streams;
  return {videos,streams,used,limit,remaining:Math.max(0,limit-used)};
}

export async function youtubeUsage() {
  const sql=neon(process.env.STREAMER_ACCOUNTS_DATABASE_URL!);
  const rows = await sql`WITH calendar AS (
    SELECT (now() AT TIME ZONE 'America/Los_Angeles')::date AS today
  )
  SELECT (today - offset_days)::text AS period,
    COALESCE(videos, 0) AS videos, COALESCE(streams, 0) AS streams
    FROM calendar CROSS JOIN generate_series(0, 6) AS days(offset_days)
    LEFT JOIN ss_youtube_daily ON day = today - offset_days
    WHERE day IS NOT NULL OR offset_days = 0
    ORDER BY offset_days`;
  const limit=Number(process.env.YOUTUBE_DAILY_QUOTA);
  const dailyLimit = Number.isSafeInteger(limit) && limit > 0 ? limit : 10000;
  const [today] = rows;
  return {
    current: youtubeEstimate(Number(today?.videos ?? 0), Number(today?.streams ?? 0), dailyLimit),
    history: rows.map((row) => ({
      period: String(row.period),
      used: youtubeEstimate(Number(row.videos), Number(row.streams), dailyLimit).used,
    })),
  };
}

export type UsageProvider = 'tts' | 'youtube';
export const accountsPerPage = 20;

export async function accountUsage(provider: UsageProvider, days: number, page: number, accountId: string | null) {
  const sql = neon(process.env.STREAMER_ACCOUNTS_DATABASE_URL!);
  const rows = accountId ? await sql`
    SELECT usage.day::text AS period, profiles.display_name,
      CASE WHEN ${provider} = 'tts' THEN tts_characters ELSE youtube_requests + 5 * youtube_streams END AS used
    FROM ss_api_account_daily usage
    LEFT JOIN streamer_accounts profiles ON profiles.id = usage.account_id
    WHERE usage.account_id = ${accountId}
      AND usage.day > (now() AT TIME ZONE 'America/Los_Angeles')::date - ${days}::integer
    ORDER BY usage.day DESC
  ` : await sql`
    WITH totals AS (
      SELECT account_id,
        sum(CASE WHEN ${provider} = 'tts' THEN tts_characters ELSE youtube_requests + 5 * youtube_streams END) AS used
      FROM ss_api_account_daily
      WHERE day > (now() AT TIME ZONE 'America/Los_Angeles')::date - ${days}::integer
      GROUP BY account_id
    )
    SELECT totals.account_id, profiles.display_name, totals.used
    FROM totals LEFT JOIN streamer_accounts profiles ON profiles.id = totals.account_id
    WHERE totals.used > 0
    ORDER BY totals.used DESC, totals.account_id
    LIMIT ${accountsPerPage + 1} OFFSET ${(page - 1) * accountsPerPage}
  `;

  if (accountId) return {
    kind: 'history' as const,
    account: { id: accountId, name: String(rows[0]?.display_name ?? '') },
    history: rows.filter((row) => Number(row.used) > 0)
      .map((row) => ({ period: String(row.period), used: Number(row.used) })),
  };

  return {
    kind: 'ranking' as const,
    ranking: rows.slice(0, accountsPerPage).map((row) => ({
      id: String(row.account_id), name: String(row.display_name ?? ''), used: Number(row.used),
    })),
    hasNext: rows.length > accountsPerPage,
  };
}
