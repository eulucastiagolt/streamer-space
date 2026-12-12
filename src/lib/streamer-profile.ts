import { neon } from '@neondatabase/serverless';

type Profile = { display_name: string };

function database() {
  const connection = process.env.STREAMER_ACCOUNTS_DATABASE_URL;
  if (!connection) throw new Error('Banco de contas indisponível');
  return neon(connection);
}

export async function readProfile(id: string) {
  const sql = database();
  const [profile] = await sql`SELECT display_name FROM streamer_accounts WHERE id = ${id}`;
  return profile as Profile | undefined;
}

export async function getProfile(id: string, name?: string) {
  const profile = await readProfile(id);
  if (profile) return profile;
  const sql = database();
  const [created] = await sql`
    INSERT INTO streamer_accounts (id, display_name)
    VALUES (${id}, ${Array.from(name?.trim() ?? '').slice(0, 100).join('')})
    ON CONFLICT (id) DO NOTHING
    RETURNING display_name
  `;
  if (created) return created as Profile;
  const [existing] = await sql`SELECT display_name FROM streamer_accounts WHERE id = ${id}`;
  return existing as Profile;
}

export function saveDisplayName(id: string, name: string) {
  return database()`
    INSERT INTO streamer_accounts (id, display_name) VALUES (${id}, ${name})
    ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = now()
  `;
}
