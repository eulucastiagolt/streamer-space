import pg from 'pg'

export const { Client } = pg
export const pool = new pg.Pool({
  connectionString: process.env.STREAMER_ACCOUNTS_DATABASE_URL,
})

export function neon() {
  function sql(parts, ...values) {
    const text = parts.reduce((s, part, i) => s + '$' + i + part)
    const run = async (client) => (await client.query(text, values)).rows
    return { run, then: (resolve, reject) => run(pool).then(resolve, reject) }
  }
  sql.transaction = async (queries) => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const rows = []
      for (const q of queries) rows.push(await q.run(client))
      await client.query('COMMIT')
      return rows
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }
  return sql
}
