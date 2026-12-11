import { randomUUID } from 'node:crypto';
import { neon } from '@neondatabase/serverless';

export async function reserveYoutubeRequest(accountId: string, videoId: string, stream: boolean) {
  const connection = process.env.STREAMER_ACCOUNTS_DATABASE_URL;
  if (!connection) throw new Error('Limites do YouTube indisponíveis');

  const sql = neon(connection);
  const id = randomUUID();
  const [, , reserved] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(1952800, 1)`,
    sql`DELETE FROM streamer_youtube_requests WHERE expires_at <= statement_timestamp()`,
    sql`
      INSERT INTO streamer_youtube_requests (id, account_id, video_id, expires_at, stream_until)
      SELECT ${id}, ${accountId}, ${videoId}, statement_timestamp() + interval '60 seconds',
          CASE WHEN ${stream} THEN statement_timestamp() + interval '40 seconds' END
      FROM streamer_youtube_requests
      HAVING count(*) < 240
         AND count(*) FILTER (WHERE account_id = ${accountId}) < 20
         AND count(*) FILTER (WHERE video_id = ${videoId}) < 60
         AND (NOT ${stream} OR (
           count(*) FILTER (WHERE stream_until > statement_timestamp()) < 24
           AND count(*) FILTER (WHERE stream_until > statement_timestamp() AND account_id = ${accountId}) < 2
           AND count(*) FILTER (WHERE stream_until > statement_timestamp() AND video_id = ${videoId}) < 8
         ))
      RETURNING id
    `,
  ], { isolationLevel: 'ReadCommitted', fetchOptions: { signal: AbortSignal.timeout(4_000) } });

  if (reserved.length === 0) return null;
  return {
    release: async () => {
      if (!stream) return;
      await sql.query('UPDATE streamer_youtube_requests SET stream_until = NULL WHERE id = $1', [id], {
        fetchOptions: { signal: AbortSignal.timeout(2_000) },
      }).catch(() => {});
    },
  };
}
