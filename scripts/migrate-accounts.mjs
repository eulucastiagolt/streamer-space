import { readFile } from 'node:fs/promises';
import { neon } from '@neondatabase/serverless';

const connection = process.env.STREAMER_ACCOUNTS_MIGRATION_URL;
if (!connection || new URL(connection).hostname.includes('-pooler')) {
  throw new Error('Configure STREAMER_ACCOUNTS_MIGRATION_URL com uma conexão direta.');
}

const sql = neon(connection);
const migrations = ['001-streamer-accounts.sql', '002-youtube-requests.sql', '003-partnerships.sql', '004-partner-edit.sql', '005-agencies.sql', '006-benefits.sql', '007-agency-google.sql', '008-agency-delete.sql', '009-desktop.sql', '010-stripe-customers.sql', '011-neon-auth-account-directory.sql', '012-desktop-sessions.sql', '013-admins.sql', '014-google-tts.sql', '015-email-studio.sql', '016-youtube-usage.sql', '017-device-names.sql', '018-api-account-usage.sql', '019-privacy-requests.sql', '020-email-notifications.sql', '021-email-template-delete.sql', '022-desktop-feedback.sql', '023-desktop-feedback-consents.sql'];
for (const filename of migrations) {
  const migration = await readFile(new URL('../db/migrations/' + filename, import.meta.url), 'utf8');
  await sql.transaction([sql.query(migration)]);
}
console.log('Migrações aplicadas.');
