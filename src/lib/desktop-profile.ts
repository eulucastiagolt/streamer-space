import { googlePhoto } from './google-photo.ts';
import { accountId, webAccountIssuer } from './streamer-account.ts';
import { deviceDb } from './device-sessions.ts';

export async function desktopProfile(id: string) {
  const issuer = webAccountIssuer();
  if (!issuer) return null;
  // Existing desktop sessions contain the account ID after legacy aliases were applied.
  const aliases = JSON.parse(process.env.STREAMER_ACCOUNT_ALIASES || '{}');
  const hash = Object.keys(aliases).find(key => aliases[key] === id) ?? id;
  const [row] = await deviceDb().query(
    'SELECT * FROM public.ss_desktop_profile($1, $2)',
    [issuer, hash], { fetchOptions: { signal: AbortSignal.timeout(2500) } }
  );
  if (!row || accountId(issuer, row.subject) !== id) return null;
  const created = row.created_at ? new Date(row.created_at) : null;
  return {
    photo: row.photo === null ? null : googlePhoto(row.photo),
    email: row.email?.trim() || null,
    createdAt: created && Number.isFinite(created.getTime()) ? created.toISOString() : null,
  };
}
