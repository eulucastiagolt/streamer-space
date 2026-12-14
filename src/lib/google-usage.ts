import { neon } from '@neondatabase/serverless';

export async function ttsUsage() {
  const sql = neon(process.env.STREAMER_ACCOUNTS_DATABASE_URL!);
  const [row] = await sql`SELECT month_start::text AS period, reserved, external_ceiling, exhausted,
    verified_until, verified_until > now()+interval '15 seconds' AND
      month_start=date_trunc('month',(now()+interval '15 seconds') AT TIME ZONE 'America/Los_Angeles')::date AS valid,
    female_ok AND male_ok AS tested FROM ss_tts_monthly
    WHERE month_start=date_trunc('month',now() AT TIME ZONE 'America/Los_Angeles')::date`;
  if (!row) return null;
  const budget = Math.max(0, 3800000 - row.external_ceiling);
  return { ...row, budget, remaining: row.exhausted || !row.valid ? 0 : Math.max(0, budget-row.reserved) };
}

export function youtubeEstimate(videos:number, streams:number, limit=10000) {
  const used=videos+5*streams;
  return {videos,streams,used,limit,remaining:Math.max(0,limit-used)};
}

export async function youtubeUsage() {
  const sql=neon(process.env.STREAMER_ACCOUNTS_DATABASE_URL!);
  const [row]=await sql`SELECT videos,streams FROM ss_youtube_daily
    WHERE day=(now() AT TIME ZONE 'America/Los_Angeles')::date`;
  const limit=Number(process.env.YOUTUBE_DAILY_QUOTA);
  return youtubeEstimate(Number(row?.videos??0),Number(row?.streams??0),
    Number.isSafeInteger(limit)&&limit>0?limit:10000);
}
