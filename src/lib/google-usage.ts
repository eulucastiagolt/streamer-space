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
