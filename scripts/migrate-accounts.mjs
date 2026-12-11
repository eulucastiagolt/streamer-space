import { readFile } from 'node:fs/promises';
import { neon } from '@neondatabase/serverless';

const connection = process.env.STREAMER_ACCOUNTS_MIGRATION_URL;
if (!connection || new URL(connection).hostname.includes('-pooler')) {
  throw new Error('Configure STREAMER_ACCOUNTS_MIGRATION_URL com uma conexão direta.');
}

const sql = neon(connection);
const migrations = ['001-streamer-accounts.sql', '002-youtube-requests.sql'];
for (const filename of migrations) {
  const migration = await readFile(new URL('../db/migrations/' + filename, import.meta.url), 'utf8');
  await sql.transaction([sql.query(migration)]);
}
console.log('Migrações aplicadas.');
