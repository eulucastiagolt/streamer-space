import { randomBytes, randomUUID } from 'node:crypto';
import type { APIContext } from 'astro';
import { deviceDb, deviceHash } from './device-sessions';
import { shortForm } from './request-body';
import { sameWebOrigin } from './streamer-web-login';

export const privacyPath = '/privacidade/solicitacoes/';
export const privacyKinds = {
  access: 'Acesso aos dados', correction: 'Correção', deletion: 'Exclusão', other: 'Outro direito ou dúvida',
} as const;
export const privacyStatuses = {
  received: 'Recebida', verification: 'Verificação de identidade', review: 'Em análise', closed: 'Encerrada',
} as const;

export type PrivacyKind = keyof typeof privacyKinds;
export type PrivacyStatus = keyof typeof privacyStatuses;
export const protocolPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const secretPattern = /^[A-Za-z0-9_-]{43}$/;
const secret = () => randomBytes(32).toString('base64url');

export function privacyHeaders(headers: Headers) {
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Referrer-Policy', 'same-origin');
  headers.set('X-Robots-Tag', 'noindex');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Security-Policy', "frame-ancestors 'none'");
}

export async function protectedForm(context: APIContext, scope: string) {
  if (!sameWebOrigin(context)) return null;
  const csrf = await context.session?.get(scope);
  const form = await shortForm(context.request);
  return csrf && form?.get('csrf') === csrf ? form : null;
}

export async function formToken(session: APIContext['session'], scope: string) {
  const previous = await session?.get(scope) as string | undefined;
  if (previous) return previous;
  const csrf = secret();
  session?.set(scope, csrf, { ttl: 900 });
  return csrf;
}

function staffIds() {
  return (process.env.STREAMER_PRIVACY_STAFF_IDS ?? '').split(',').map(value => value.trim())
    .filter(value => /^[a-f0-9]{64}$/.test(value));
}

export function privacyIntakeAvailable() {
  return staffIds().length > 0;
}

export function privacyStaff(id: string) {
  return staffIds().includes(id);
}

export async function submitPrivacyRequest(
  kind: PrivacyKind, details: string, accountId: string | null, contact: string | null,
) {
  const sql = deviceDb();
  const receipt = accountId ? null : secret();
  const [request] = await sql`
    INSERT INTO ss_privacy_requests (id, account_id, receipt_hash, kind, contact, details)
    VALUES (${randomUUID()},${accountId},${receipt ? deviceHash(receipt) : null},${kind},${contact},${details})
    ON CONFLICT (account_id) WHERE kind='deletion' AND status<>'closed' DO NOTHING
    RETURNING id`;
  if (request) return { id: request.id as string, receipt };
  const [pending] = await sql`SELECT id FROM ss_privacy_requests
    WHERE account_id=${accountId} AND kind='deletion' AND status<>'closed'`;
  if (!pending) throw Error('Solicitação indisponível');
  return { id: pending.id as string, receipt: null };
}

type PrivacySummary = { id: string; kind: PrivacyKind; status: PrivacyStatus; created_at: string; updated_at: string };

export async function accountPrivacyRequests(id: string, includeResponse: boolean) {
  return await deviceDb()`SELECT id, kind, status, created_at, updated_at, CASE WHEN ${includeResponse} THEN response END AS response
    FROM ss_privacy_requests WHERE account_id=${id} ORDER BY created_at DESC LIMIT 50` as (PrivacySummary & { response: string | null })[];
}

export async function privacyReceipt(protocol: string, key: string) {
  if (!protocolPattern.test(protocol) || !secretPattern.test(key)) return null;
  const [row] = await deviceDb()`SELECT id, kind, status, created_at, updated_at FROM ss_privacy_requests
    WHERE id=${protocol} AND account_id IS NULL AND receipt_hash=${deviceHash(key)}`;
  return (row as PrivacySummary | undefined) ?? null;
}

export async function createExportGrant(account: string) {
  const token = secret();
  const sql = deviceDb();
  await sql.transaction([
    sql`DELETE FROM ss_privacy_downloads WHERE expires_at<=now()`,
    sql`INSERT INTO ss_privacy_downloads VALUES (${deviceHash(token)}, ${account}, now()+interval '5 minutes')`,
  ]);
  return token;
}

export async function consumeExportGrant(account: string, token: string) {
  if (!secretPattern.test(token)) return false;
  const [grant] = await deviceDb()`DELETE FROM ss_privacy_downloads
    WHERE token_hash=${deviceHash(token)} AND account_id=${account} AND expires_at>now() RETURNING 1`;
  return !!grant;
}
