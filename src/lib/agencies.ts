import { neon } from '@neondatabase/serverless';
import { randomBytes, createHash } from 'node:crypto';
import { sendAgencyInvite } from './agency-mail.ts';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const tokenPattern = /^[0-9a-f]{64}$/;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
export const agencyDb = () => neon(process.env.STREAMER_BENEFITS_DATABASE_URL!);
export const validAgencyId = (id: string) => uuid.test(id);

export function agencyEmail(value: string) {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error('E-mail inválido');
  return email;
}

function settings(form: FormData) {
  const name = String(form.get('name') ?? '').trim();
  const capacity = Number(form.get('capacity'));
  const days = Number(form.get('days'));
  if (!name || name.length > 100 || !Number.isInteger(capacity) || capacity < 1 ||
      capacity > 10000 || !form.has('days') || ![0, 30, 90, 365].includes(days)) throw Error('Dados inválidos');
  return { name, capacity, days, manage: form.get('manage') === 'on', pro: form.get('pro') === 'on' };
}

export function listAgencies() {
  return agencyDb()`SELECT a.id,a.name,a.email,a.capacity,a.manage_members,a.pro_enabled,a.pro_days,a.enabled,
      a.activated_at IS NOT NULL AS activated,count(m.email)::int AS member_count
    FROM ss_agencies a LEFT JOIN ss_agency_members m ON m.agency_id=a.id
    GROUP BY a.id ORDER BY a.name`;
}

export async function createAgency(form: FormData, adminOrigin: string, actor: string, dev = false) {
  const name = String(form.get('name') ?? '').trim();
  if (!name || name.length > 100) throw Error('Nome inválido');
  const email = agencyEmail(String(form.get('email') ?? ''));
  const token = randomBytes(32).toString('hex');
  const [agency] = await agencyDb()`WITH created AS (INSERT INTO ss_agencies
    (name,email,capacity,manage_members,pro_enabled,pro_days,activation_hash,activation_expires)
    VALUES (${name},${email},1,false,false,30,${digest(token)},now()+interval '48 hours')
    RETURNING id,email), logged AS (INSERT INTO ss_audit(actor,action,target) SELECT ${actor},'Agência criada',id FROM created) SELECT * FROM created`;
  return { ...await issueLink(agency.email, token, adminOrigin, dev), agencyId: agency.id };
}

export async function updateAgency(id: string, form: FormData, origin: string, actor: string, dev = false) {
  const email = agencyEmail(String(form.get('email') ?? ''));
  const previous = agencyEmail(String(form.get('previousEmail') ?? ''));
  const changed = email !== previous;
  const token = randomBytes(32).toString('hex');
  const { name, capacity, days, manage, pro } = settings(form);
  const enabled = form.get('enabled') === 'on';
  const sql = agencyDb();
  const [, rows] = await sql.transaction([
    sql`SELECT id FROM ss_agencies WHERE id=${id} FOR UPDATE`,
    sql`WITH changed AS (UPDATE ss_agencies SET name=${name},capacity=${capacity},pro_days=${days},
      manage_members=${manage},pro_enabled=${pro},enabled=${enabled},
      email=${email},
      activated_at=CASE WHEN ${changed} THEN NULL ELSE activated_at END,
      password_hash=CASE WHEN ${changed} THEN NULL ELSE password_hash END,
      activation_hash=CASE WHEN ${changed} THEN ${enabled ? digest(token) : null} ELSE activation_hash END,
      activation_expires=CASE WHEN NOT ${changed} THEN activation_expires
        WHEN ${enabled} THEN now()+interval '48 hours' ELSE NULL END,
      session_version=CASE WHEN ${changed} OR (enabled AND NOT ${enabled}) THEN gen_random_uuid() ELSE session_version END
      WHERE id=${id} AND email=${previous} AND ${capacity}>=(SELECT count(*) FROM ss_agency_members WHERE agency_id=${id})
      RETURNING id) INSERT INTO ss_audit(actor,action,target) SELECT ${actor},${changed ? 'Acesso da agência alterado' : 'Agência atualizada'},id FROM changed RETURNING target`,
  ], { isolationLevel: 'ReadCommitted' });
  if (!rows.length) throw Error('Cadastro desatualizado ou capacidade insuficiente.');
  if (changed && enabled) return issueLink(email, token, origin, dev);
}

async function issueLink(email: string, token: string, adminOrigin: string, dev: boolean) {
  const publicOrigin = process.env.AGENCY_PUBLIC_ORIGIN;
  const configured = publicOrigin ? URL.parse(publicOrigin) : null;
  const validPublicOrigin = configured?.protocol === 'https:' && !configured.username && !configured.password &&
    configured.pathname === '/' && !configured.search && !configured.hash;
  const validDevelopmentOrigin = dev && configured?.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(configured.hostname) &&
    !configured.username && !configured.password && configured.pathname === '/' &&
    !configured.search && !configured.hash;
  const sendOrigin = validPublicOrigin || validDevelopmentOrigin ? configured.origin : null;
  const origin = sendOrigin ?? adminOrigin;
  const link = new URL('/agencia/ativar/#' + token, origin).href;
  const emailStatus = sendOrigin
    ? await sendAgencyInvite(email, link, 'agency-invite/' + digest(token))
    : 'not-configured';
  return { link, emailStatus };
}

export async function renewAgencyInvite(id: string, adminOrigin: string, actor: string, dev = false) {
  const token = randomBytes(32).toString('hex');
  const [agency] = await agencyDb()`WITH renewed AS (UPDATE ss_agencies
    SET activation_hash=${digest(token)},activation_expires=now()+interval '48 hours'
    WHERE id=${id} AND enabled RETURNING id,email), logged AS (INSERT INTO ss_audit(actor,action,target) SELECT ${actor},'Convite de agência renovado',id FROM renewed) SELECT email FROM renewed`;
  if (!agency) throw Error('Agência indisponível');
  return issueLink(agency.email, token, adminOrigin, dev);
}

type AgencyUser = { email?: string; emailVerified: boolean } | null;

export async function activateAgency(token: string, user: AgencyUser) {
  if (!tokenPattern.test(token) || !user?.emailVerified || !user.email) return false;
  const [changed] = await agencyDb()`UPDATE ss_agencies SET activated_at=now(),
    activation_hash=NULL,activation_expires=NULL
    WHERE enabled AND email=${agencyEmail(user.email)} AND activation_hash=${digest(token)}
    AND activation_expires>now() RETURNING id`;
  return !!changed;
}

export async function currentAgency(user: AgencyUser) {
  if (!user?.emailVerified || !user.email) return null;
  const [row] = await agencyDb()`SELECT id,name,email,capacity,manage_members,pro_enabled,pro_days
    FROM ss_agencies WHERE email=${agencyEmail(user.email)} AND activated_at IS NOT NULL AND enabled`;
  return row ?? null;
}

export async function deleteAgency(id: string, confirmation: string, actor: string) {
  if (!validAgencyId(id)) throw Error('Agência inválida');
  const email = agencyEmail(confirmation);
  const sql = agencyDb();
  const [, , removed] = await sql.transaction([
    sql`SELECT id FROM ss_agencies WHERE id=${id} FOR UPDATE`,
    sql`DELETE FROM ss_agency_members m USING ss_agencies a
        WHERE m.agency_id=a.id AND a.id=${id} AND a.email=${email}`,
    sql`WITH deleted AS (
        DELETE FROM ss_agencies WHERE id=${id} AND email=${email} RETURNING id
      ) INSERT INTO ss_audit(actor,action,target)
        SELECT ${actor},'Agência excluída',id FROM deleted RETURNING target`
  ], { isolationLevel: 'ReadCommitted' });
  if (!removed.length) throw Error('Confirmação inválida');
}

export function agencyMembers(id: string) {
  return agencyDb()`SELECT email,joined_at FROM ss_agency_members WHERE agency_id=${id} ORDER BY joined_at DESC`;
}

export async function changeAgencyMember(id: string, address: string, operation: 'add' | 'remove', adminActor: string | null) {
  const email = agencyEmail(address);
  const sql = agencyDb();
  const [, rows] = await sql.transaction([
    sql`SELECT id FROM ss_agencies WHERE id=${id} FOR UPDATE`,
    operation === 'add' ? sql`WITH added AS (INSERT INTO ss_agency_members(agency_id,email)
      SELECT id,${email} FROM ss_agencies a WHERE id=${id} AND (${!!adminActor} OR (enabled AND manage_members))
      AND (SELECT count(*) FROM ss_agency_members WHERE agency_id=a.id)<capacity
      ON CONFLICT DO NOTHING RETURNING agency_id) INSERT INTO ss_audit(actor,action,target) SELECT ${adminActor ?? id},'Associado incluído',agency_id FROM added RETURNING target` :
      sql`WITH removed AS (DELETE FROM ss_agency_members m USING ss_agencies a WHERE a.id=m.agency_id
        AND a.id=${id} AND m.email=${email} AND (${!!adminActor} OR (a.enabled AND a.manage_members))
        RETURNING m.agency_id) INSERT INTO ss_audit(actor,action,target) SELECT ${adminActor ?? id},'Associado removido',agency_id FROM removed RETURNING target`,
  ], { isolationLevel: 'ReadCommitted' });
  if (!rows.length) throw Error('Operação indisponível');
}

export async function agencyBenefit(id: string) {
  if (!process.env.STREAMER_BENEFITS_DATABASE_URL) return null;
  const sql = agencyDb();
  // A tabela de identidades guarda somente o e-mail que o Neon Auth verificou na sessão web.
  const [row] = await sql`SELECT a.name,CASE WHEN a.pro_days>0 THEN m.joined_at+a.pro_days*interval '1 day' END AS until
    FROM ss_agency_identities i JOIN ss_agency_members m ON m.email=i.email
    JOIN ss_agencies a ON a.id=m.agency_id
    WHERE i.account_id=${id} AND a.enabled AND a.pro_enabled
      AND (a.pro_days=0 OR m.joined_at+a.pro_days*interval '1 day'>now())
    ORDER BY until DESC NULLS FIRST LIMIT 1`;
  return row ? { name: String(row.name), until: row.until as string | null } : null;
}

export async function syncAgencyIdentity(id: string, verifiedEmail?: string) {
  if (!process.env.STREAMER_BENEFITS_DATABASE_URL) return;
  const sql = agencyDb();
  if (!verifiedEmail) {
    await sql`DELETE FROM ss_agency_identities WHERE account_id=${id}`;
    return;
  }
  const email = agencyEmail(verifiedEmail);
  await sql`INSERT INTO ss_agency_identities(account_id,email) VALUES(${id},${email})
    ON CONFLICT(account_id) DO UPDATE SET email=excluded.email WHERE ss_agency_identities.email<>excluded.email`;
}
