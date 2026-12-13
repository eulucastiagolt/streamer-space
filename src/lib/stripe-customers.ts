import { neon } from '@neondatabase/serverless';

function database(env: NodeJS.ProcessEnv) {
  const connection = env.STREAMER_ACCOUNTS_DATABASE_URL;
  if (!connection) throw Error('Banco de contas indisponível');
  return neon(connection);
}

export async function stripeCustomer(account: string, env: NodeJS.ProcessEnv) {
  const sql = database(env);
  const [row] = await sql`SELECT customer_id FROM ss_stripe_customers WHERE account_id = ${account}`;
  return row?.customer_id as string | undefined;
}

export async function saveStripeCustomer(account: string, customer: string, env: NodeJS.ProcessEnv) {
  const sql = database(env);
  const [row] = await sql`
    INSERT INTO ss_stripe_customers (account_id, customer_id)
    VALUES (${account}, ${customer})
    ON CONFLICT (account_id) DO NOTHING
    RETURNING customer_id
  `;
  const id = row?.customer_id ?? await stripeCustomer(account, env);
  if (typeof id !== 'string') throw Error('Cliente Stripe indisponível');
  return id;
}
