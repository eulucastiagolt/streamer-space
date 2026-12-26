import { Client } from '@neondatabase/serverless';
import { accountId, webAccountIssuer } from '../src/lib/streamer-account.ts';
import { billing, billingAvailable } from '../src/lib/billing.ts';
import { siteOrigin } from '../src/lib/desktop-origin.ts';

const connectionString = process.env.STREAMER_ACCOUNTS_MIGRATION_URL;
const issuer = webAccountIssuer();
const dev = process.argv[2] === '--sandbox';
const url = new URL(dev ? 'http://localhost' : siteOrigin);
if (
  !connectionString ||
  new URL(connectionString).hostname.includes('-pooler') ||
  !issuer ||
  !billingAvailable(url, dev) ||
  (!dev && process.argv[2] !== '--live')
)
  throw Error('Confira ambiente, Stripe e modo de ativação.');
const db = new Client({ connectionString });
await db.connect();
try {
  await db.query('BEGIN');
  await db.query('LOCK TABLE ss_trial_release IN EXCLUSIVE MODE');
  if (!(await db.query('SELECT FROM ss_trial_release')).rowCount) {
    await db.query('SELECT "accountId","userId","providerId" FROM neon_auth.account LIMIT 0');
    const paid = [];
    const { rows } = await db.query('SELECT account_id FROM ss_stripe_customers');
    const users = async () =>
      (await db.query('SELECT id FROM neon_auth."user"')).rows.map((row) => accountId(issuer, row.id));
    for (const id of dev ? await users() : rows.map((row) => row.account_id)) {
      if ((await billing(url, dev, id).status()).active) paid.push(id);
    }
    await db.query('LOCK TABLE neon_auth."user" IN SHARE MODE');
    await db.query('SELECT ss_activate_trials($1,$2)', [await users(), paid]);
  }
  await db.query('COMMIT');
  console.log('Ativação registrada. Uma execução repetida preserva o estado anterior.');
} finally {
  await db.end();
}
