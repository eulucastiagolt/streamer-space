import { z } from 'zod';
import { deviceDb } from './device-sessions.ts';

const usdMicrosPerCoin = 3900;

export const earningsDetail = (coins: number) => {
  const dollars = (Math.round(coins * usdMicrosPerCoin / 10000) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `US$ ${dollars} · ${coins.toLocaleString('pt-BR')} ${coins === 1 ? 'diamante' : 'diamantes'}`;
};

const entry = z.object({
  sessionId: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
  date: z.string().date().refine(value => !value.startsWith('0000')),
  coins: z.number().int().positive().max(2147483647),
  microsPerCoin: z.number().int().positive().max(1000000).optional(),
  usdBrlMicros: z.number().int().min(1000).max(100000000).optional(),
}).refine(item => item.usdBrlMicros !== undefined || item.microsPerCoin !== undefined);

const batch = z.object({
  username: z.string().trim().regex(/^@?[\w.-]{1,64}$/).regex(/[a-z0-9_]/i)
    .transform(value => value.replace(/^@/, '').toLowerCase()),
  revision: z.number().int().positive().max(2147483647),
  entries: z.array(entry).max(100),
});

export async function syncEarnings(id: string, input: unknown, now = Date.now()) {
  const date = new Date(now - 3 * 3600000).toISOString().slice(0, 10);
  const parsed = batch.safeParse(input);
  if (!parsed.success || parsed.data.entries.some(item => item.date > date))
    return { status: 422, body: { error: { code: 'invalid_earnings' } } };

  const { username, revision, entries } = parsed.data;
  const unique = new Map<string, z.infer<typeof entry>>();
  for (const item of entries) {
    const key = item.date + item.sessionId;
    const existing = unique.get(key);
    if (existing) existing.coins = Math.max(existing.coins, item.coins);
    else unique.set(key, item);
  }

  const sql = deviceDb();
  const totals = sql`WITH amounts AS (
      SELECT coins, day=${date} AS today, day>=${date.slice(0, 7) + '-01'} AS this_month,
        coins::bigint * coalesce(round(usd_brl_micros::numeric * ${usdMicrosPerCoin} / 1000000), micros_per_coin) AS micros FROM ss_tiktok_earnings
      WHERE account_id=${id} AND revision=${revision}
        AND day BETWEEN ${date.slice(0, 4) + '-01-01'} AND ${date}
    )
    SELECT
      div(coalesce(sum(micros) FILTER (WHERE today),0)+5000,10000) AS daily,
      div(coalesce(sum(micros) FILTER (WHERE this_month),0)+5000,10000) AS monthly,
      div(coalesce(sum(micros),0)+5000,10000) AS yearly,
      coalesce(sum(coins) FILTER (WHERE today),0) AS day_coins,
      coalesce(sum(coins) FILTER (WHERE this_month),0) AS month_coins,
      coalesce(sum(coins),0) AS year_coins
    FROM amounts HAVING EXISTS (
      SELECT FROM ss_tiktok_live WHERE account_id=${id} AND username=${username} AND revision=${revision}
    )`;
  const [row] = entries.length === 0 ? await totals : (await sql.transaction([
    sql`SELECT revision FROM ss_tiktok_live WHERE account_id=${id} FOR UPDATE`,
    sql`INSERT INTO ss_tiktok_earnings AS e
      (account_id, revision, session_id, day, coins, micros_per_coin, usd_brl_micros)
      SELECT p.account_id, p.revision, x."sessionId", x.date, x.coins,
        coalesce(round(x."usdBrlMicros"::numeric * ${usdMicrosPerCoin} / 1000000), x."microsPerCoin"), x."usdBrlMicros"
      FROM ss_tiktok_live p CROSS JOIN jsonb_to_recordset(${JSON.stringify([...unique.values()])}::jsonb)
        AS x("sessionId" text, date date, coins integer, "microsPerCoin" integer, "usdBrlMicros" integer)
      WHERE p.account_id=${id} AND p.username=${username} AND p.revision=${revision}
      ON CONFLICT (account_id, revision, session_id, day)
      DO UPDATE SET coins=excluded.coins WHERE excluded.coins>e.coins`,
    totals,
  ]))[2];
  if (!row) return { status: 409, body: { error: { code: 'profile_conflict' } } };
  return { status: 200, body: {
    date, usdMicrosPerCoin, dayCents: Number(row.daily), monthCents: Number(row.monthly), yearCents: Number(row.yearly),
    dayCoins: Number(row.day_coins), monthCoins: Number(row.month_coins), yearCoins: Number(row.year_coins),
  } };
}
