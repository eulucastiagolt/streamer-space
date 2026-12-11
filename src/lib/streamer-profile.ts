import { neon } from '@neondatabase/serverless';

const avatarTypes = ['image/png', 'image/jpeg', 'image/webp'] as const;
type AvatarType = typeof avatarTypes[number];
type Profile = { display_name: string; has_avatar: boolean };
export const avatarLimit = 1024 * 1024;

function database() {
  const connection = process.env.STREAMER_ACCOUNTS_DATABASE_URL;
  if (!connection) throw new Error('Banco de contas indisponível');
  return neon(connection);
}

export async function getProfile(id: string, name?: string) {
  const sql = database();
  const [profile] = await sql`SELECT display_name, avatar IS NOT NULL AS has_avatar FROM streamer_accounts WHERE id = ${id}`;
  if (profile) return profile as Profile;
  const [created] = await sql`
    INSERT INTO streamer_accounts (id, display_name)
    VALUES (${id}, ${Array.from(name?.trim() ?? '').slice(0, 100).join('')})
    ON CONFLICT (id) DO NOTHING
    RETURNING display_name, false AS has_avatar
  `;
  if (created) return created as Profile;
  const [existing] = await sql`SELECT display_name, avatar IS NOT NULL AS has_avatar FROM streamer_accounts WHERE id = ${id}`;
  return existing as Profile;
}

export function saveDisplayName(id: string, name: string) {
  return database()`
    INSERT INTO streamer_accounts (id, display_name) VALUES (${id}, ${name})
    ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = now()
  `;
}

export async function readAvatar(id: string) {
  const [row] = await database()`
    SELECT encode(avatar, 'base64') AS avatar, avatar_type FROM streamer_accounts
    WHERE id = ${id} AND avatar IS NOT NULL
  `;
  if (!row) return null;
  return { bytes: Uint8Array.from(Buffer.from(row.avatar, 'base64')), type: row.avatar_type as AvatarType };
}

export function saveAvatar(id: string, image: { type: AvatarType; bytes: Buffer } | null, name = '') {
  const avatar = image?.bytes.toString('base64') ?? null;
  const type = image?.type ?? null;
  return database()`
    INSERT INTO streamer_accounts (id, display_name, avatar, avatar_type)
    VALUES (${id}, ${Array.from(name.trim()).slice(0, 100).join('')}, decode(${avatar}, 'base64'), ${type})
    ON CONFLICT (id) DO UPDATE SET avatar = EXCLUDED.avatar, avatar_type = EXCLUDED.avatar_type, updated_at = now()
  `;
}

export async function parseAvatar(file: File) {
  if (!file.size || file.size > avatarLimit) return null;
  const bytes = Buffer.from(await file.arrayBuffer());
  let type: AvatarType;
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) type = 'image/png';
  else if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) type = 'image/jpeg';
  else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') type = 'image/webp';
  else return null;
  return file.type === type ? { type, bytes } : null;
}
