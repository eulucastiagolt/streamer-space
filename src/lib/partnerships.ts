import { neon, NeonDbError } from '@neondatabase/serverless';
import { createHash, randomBytes } from 'node:crypto';
import { agencyBenefit } from './agencies.ts';
import { accountId, webAccountIssuer } from './streamer-account.ts';

type User = { id: string; email?: string; emailVerified?: boolean };
export const kinds = ['Streamer','Embaixador','Campanha','Equipe'];
export const terms = new Map([[30,'30 dias'],[90,'90 dias'],[365,'1 ano'],[0,'Vitalício']]);
export async function isAdmin(user?: User | null) {
  if (!user?.emailVerified || !/^[a-f0-9]{64}$/.test(user.id) || !process.env.STREAMER_BENEFITS_DATABASE_URL) return false;
  try {
    const rows = await db()`SELECT 1 FROM public.ss_admins WHERE account_id=${user.id}`;
    return rows.length === 1;
  } catch {
    console.error('[admin] Falha ao consultar permissões.');
    return false;
  }
}
const db = () => neon(process.env.STREAMER_BENEFITS_DATABASE_URL!);
const hash = (s: string) => createHash('sha256').update(s.trim().toUpperCase()).digest('hex');
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export async function benefit(id: string) {
  if (process.env.STREAMER_ACCOUNTS_DATABASE_URL) {
    const [bonus] = await neon(process.env.STREAMER_ACCOUNTS_DATABASE_URL)`SELECT pro_until FROM ss_affiliates
      WHERE account_id=${id} AND pro_until>now()`;
    if (bonus) return { name: 'Indicações', until: bonus.pro_until as string };
  }
  if (!process.env.STREAMER_BENEFITS_DATABASE_URL) return null;
  const [row] = await db()`SELECT coalesce(b.name,p.name,CASE WHEN to_jsonb(c)->>'recipient_account_id' IS NOT NULL THEN 'Convite' END) name, g.ends_at FROM ss_grants g JOIN ss_passes c ON c.id=g.pass
    LEFT JOIN ss_benefits b ON b.id=c.benefit LEFT JOIN ss_partners p ON p.id=c.partner WHERE g.account_id=${id} AND g.revoked_at IS NULL
    AND (g.ends_at IS NULL OR g.ends_at>now()) LIMIT 1`;
  return row ? { name: String(row.name), until: row.ends_at as string | null } : agencyBenefit(id);
}

export async function overview(user: User) {
  if (!await isAdmin(user)) throw Error('Acesso negado');
  const sql = db();
  const [partners, passes, grants, audit, accounts, benefits] = await sql.transaction([
    sql`SELECT p.*, count(g.id)::int used FROM ss_partners p LEFT JOIN ss_passes c ON c.partner=p.id
        LEFT JOIN ss_grants g ON g.pass=c.id AND g.revoked_at IS NULL AND (g.ends_at IS NULL OR g.ends_at>now())
        GROUP BY p.id ORDER BY p.created_at DESC`,
    sql`SELECT c.id,c.benefit,c.kind,c.label,c.email,c.notes,c.days,c.max_uses,c.expires_at,to_jsonb(c)->>'recipient_account_id' recipient_account_id,a.display_name recipient_name,
        coalesce(b.name,p.name,CASE WHEN to_jsonb(c)->>'recipient_account_id' IS NOT NULL THEN 'Convite' END) name,count(g.id)::int uses,
        CASE WHEN c.disabled_at IS NOT NULL THEN 'Desativado' WHEN count(g.id)>=c.max_uses THEN 'Esgotado'
        WHEN c.expires_at<=now() THEN 'Expirado' ELSE 'Ativo' END status
        FROM ss_passes c LEFT JOIN ss_benefits b ON b.id=c.benefit LEFT JOIN ss_partners p ON p.id=c.partner LEFT JOIN ss_grants g ON g.pass=c.id
        LEFT JOIN streamer_accounts a ON a.id=(to_jsonb(c)->>'recipient_account_id')
        WHERE c.label <> 'Concessão direta' AND to_jsonb(c)->>'archived_at' IS NULL
        GROUP BY c.id,p.name,b.name,a.display_name ORDER BY c.created_at DESC`,
    sql`SELECT g.*,coalesce(p.name,b.name,CASE WHEN to_jsonb(c)->>'recipient_account_id' IS NOT NULL THEN 'Convite' END) name,c.label,a.display_name,CASE WHEN g.revoked_at IS NOT NULL THEN 'Revogado'
        WHEN g.ends_at<=now() THEN 'Expirado' ELSE 'Ativo' END status
        FROM ss_grants g JOIN ss_passes c ON c.id=g.pass LEFT JOIN ss_benefits b ON b.id=c.benefit LEFT JOIN ss_partners p ON p.id=c.partner
        LEFT JOIN streamer_accounts a ON a.id=g.account_id ORDER BY g.issued_at DESC`,
    sql`SELECT * FROM ss_audit ORDER BY id DESC LIMIT 100`,
    sql`SELECT id, display_name FROM streamer_accounts ORDER BY display_name,id`,
    sql`SELECT * FROM ss_benefits ORDER BY name`,
  ]);
  return { benefits, partners, passes, grants, audit, accounts: accounts as {id:string; display_name:string}[] };
}

export function partnerFailure(error: unknown) {
  if (error instanceof NeonDbError) {
    const code = /^[0-9A-Z]{5}$/.test(error.code ?? '') ? error.code : undefined;
    if (code === '23505') {
      return { status: 409, reason: error.constraint === 'ss_partners_account_id_key' ? 'account_linked' : 'duplicate' };
    }
    if (code === '23503') return { status: 409, reason: 'missing_reference' };
    if (code === '23514') return { status: 422, reason: 'constraint_violation' };
    return { status: 500, reason: 'database', code };
  }
  if (error instanceof Error) {
    switch (error.message) {
      case 'Conta inválida': return { status: 422, reason: 'invalid_account' };
      case 'Dados inválidos': return { status: 422, reason: 'invalid_fields' };
      case 'Indisponível': return { status: 409, reason: 'partner_update_conflict' };
      case 'Acesso negado': return { status: 403, reason: 'access_denied' };
      case 'Diretório de contas indisponível': return { status: 500, reason: 'directory_unavailable' };
    }
  }
  return { status: 500, reason: 'unexpected' };
}

export async function change(user: User, data: FormData) {
  const get = (k: string) => String(data.get(k) ?? '').trim();
  const action = get('action');
  if (action !== 'redeem' && !await isAdmin(user)) throw Error('Acesso negado');
  const sql = db();
  const actor = user.id;
  let statement;
  let secret = '';
  const invalid = () => { throw Error('Dados inválidos'); };
  function commissionRate() {
    const rate = get('commission') || (action === 'reactivatePartner' ? '' : '10');
    const bps = Math.round(Number(rate)*100);
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(rate) || bps>10000) invalid();
    return bps;
  }
  if (action === 'benefit') {
    const name=get('name'), days=Number(get('days'));
    if (!name || name.length>80 || !get('days') || !terms.has(days)) invalid();
    statement=sql`WITH added AS (INSERT INTO ss_benefits(name,days) VALUES(${name},${days}) RETURNING id)
      INSERT INTO ss_audit(actor,action,target) SELECT ${actor},'Benefício criado',id FROM added RETURNING target`;
  } else if (action === 'reactivatePartner') {
    if (!uuid.test(get('id'))) invalid();
    statement=sql`WITH resumed AS (
      UPDATE ss_partners SET commission_bps=${commissionRate()},
        program_pauses=program_pauses + tstzmultirange(tstzrange(date_trunc('second',program_ended_at),clock_timestamp(),'[)')),
        program_ended_at=NULL
      WHERE id=${get('id')} AND account_id IS NOT NULL AND program_ended_at IS NOT NULL RETURNING id
    ) INSERT INTO ss_audit(actor,action,target)
      SELECT ${actor},'Participação no programa reativada',id FROM resumed RETURNING target`;
  } else if (action === 'endPartnerProgram') {
    if (get('confirm') !== 'yes' || !uuid.test(get('id'))) invalid();
    statement=sql`WITH ended AS (
      UPDATE ss_partners SET program_ended_at=clock_timestamp()
      WHERE id=${get('id')} AND account_id IS NOT NULL AND program_ended_at IS NULL RETURNING id
    ) INSERT INTO ss_audit(actor,action,target)
      SELECT ${actor},'Participação no programa encerrada',id FROM ended RETURNING target`;
  } else if (action === 'partner' || action === 'editPartner') {
    const name = get('name'), kind = get('kind'), cap = action==='partner' ? 1 : Number(get('capacity'));
    if (!name || name.length>80 || !kinds.includes(kind) || !Number.isInteger(cap) || cap<1 || cap>10000) invalid();
    const account = get('account') || null;
    const frequency = get('frequency') || 'first';
    if (!['first','recurring'].includes(frequency)) invalid();
    const recurring = frequency === 'recurring';
    const bps = commissionRate();
    if (account) {
      const issuer = webAccountIssuer();
      if (!issuer || !process.env.STREAMER_ACCOUNTS_DATABASE_URL) throw Error('Diretório de contas indisponível');
      if (!/^[a-f0-9]{64}$/.test(account)) throw Error('Conta inválida');
      const users = await neon(process.env.STREAMER_ACCOUNTS_DATABASE_URL!)`SELECT id FROM neon_auth."user"`;
      if (!users.some(u=>accountId(issuer,u.id)===account)) throw Error('Conta inválida');
    }
    const id=get('id'), benefit=get('benefit')||null, coupon=get('coupon')||null;
    if ((benefit && !uuid.test(benefit)) || (coupon && !uuid.test(coupon))) invalid();
    if(action==='editPartner' && !uuid.test(id)) invalid();
    statement = action==='editPartner' ? sql`WITH changed AS (
      UPDATE ss_partners p SET account_id=${account},
      commission_recurring=CASE WHEN program_ended_at IS NULL THEN ${recurring}::boolean ELSE commission_recurring END,
      commission_bps=CASE WHEN program_ended_at IS NULL THEN ${bps}::integer ELSE commission_bps END,name=${name},kind=${kind},capacity=${cap}, benefit=${benefit}, coupon=${coupon}
      WHERE (${coupon}::uuid IS NULL OR EXISTS (SELECT FROM ss_passes WHERE id=${coupon} AND kind='Cupom' AND to_jsonb(ss_passes)->>'archived_at' IS NULL))
      AND (p.account_id IS NULL OR p.account_id=${account})
      AND p.id=${id} AND ${cap} >= (SELECT count(*) FROM ss_grants g JOIN ss_passes c ON c.id=g.pass
        WHERE c.partner=p.id AND g.revoked_at IS NULL AND (g.ends_at IS NULL OR g.ends_at>now()))
      RETURNING id)
      INSERT INTO ss_audit(actor,action,target) SELECT ${actor},'Parceiro atualizado',id FROM changed RETURNING target`
      : sql`WITH added AS (INSERT INTO ss_partners(name,kind,capacity,account_id,commission_bps,commission_recurring) VALUES(${name},${kind},${cap},${account},${bps},${recurring}) RETURNING id)
      INSERT INTO ss_audit(actor,action,target) SELECT ${actor},'Parceiro criado',id FROM added RETURNING target`;
  } else if (action === 'grant') {
    const partner = get('partner'), recipient = get('account'), days = Number(get('days'));
    const issuer = webAccountIssuer();
    if (!uuid.test(partner) || !/^[a-f0-9]{64}$/.test(recipient) || !get('days') ||
        !terms.has(days) || get('confirm') !== 'yes' || !issuer) throw Error('Dados inválidos');
    const users = await neon(process.env.STREAMER_ACCOUNTS_DATABASE_URL!)`SELECT id FROM neon_auth."user"`;
    if (!users.some(u => accountId(issuer,u.id) === recipient) || await agencyBenefit(recipient)) invalid();
    // Reuse the existing quota and revocation model without issuing a redeemable link.
    statement = sql`WITH reserved AS (
      INSERT INTO ss_passes(partner,kind,digest,label,days,max_uses,expires_at,disabled_at)
      SELECT p.id,'Convite',${hash(randomBytes(32).toString('hex'))},'Concessão direta',${days},1,now(),now()
      FROM ss_partners p WHERE p.id=${partner}
      AND NOT EXISTS (SELECT 1 FROM ss_grants WHERE account_id=${recipient}
        AND revoked_at IS NULL AND (ends_at IS NULL OR ends_at>now()))
      AND (SELECT count(*) FROM ss_grants g JOIN ss_passes c ON c.id=g.pass WHERE c.partner=p.id
        AND g.revoked_at IS NULL AND (g.ends_at IS NULL OR g.ends_at>now()))<p.capacity
      RETURNING id,days
    ), added AS (
      INSERT INTO ss_grants(pass,account_id,ends_at)
      SELECT id,${recipient},CASE WHEN days>0 THEN now()+days*interval '1 day' END FROM reserved RETURNING id
    ) INSERT INTO ss_audit(actor,action,target) SELECT ${actor},'Pro concedido',id FROM added RETURNING target`;
  } else if (action === 'coupon' || action === 'editCoupon' || action === 'invite') {
    const editing = action === 'editCoupon';
    const invite = action === 'invite';
    const destination = get('recipient');
    const legacyPartner = get('partner');
    const partner = invite ? (destination.startsWith('partner:') ? destination.slice(8) : destination ? '' : legacyPartner) : '';
    const recipient = invite && destination.startsWith('account:') ? destination.slice(8) : '';
    const email = get('email').toLowerCase(), notes = get('notes');
    const benefit = get('benefit'), days = Number(get('days')), uses = invite ? 1 : Number(get('uses')), validity = editing && !get('validity') ? null : Number(get('validity'));
    const code = invite ? randomBytes(24).toString('hex') : get('code').toUpperCase();
    if ((invite ? (destination && legacyPartner) || (!uuid.test(partner) && !/^[a-f0-9]{64}$/.test(recipient)) ||
        !get('days') || !terms.has(days) : !uuid.test(benefit)) || !Number.isInteger(uses) || uses<1 || uses>10000 ||
        (validity !== null && (!Number.isInteger(validity) || validity<1 || validity>365)) || notes.length>250 ||
        (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length>254)) ||
        (!invite && !/^[A-Z0-9-]{6,40}$/.test(code))) invalid();
    if (recipient) {
      const issuer = webAccountIssuer(), connection = process.env.STREAMER_ACCOUNTS_DATABASE_URL;
      if (!issuer || !connection) throw Error('Diretório de contas indisponível');
      const users = await neon(connection)`SELECT id FROM neon_auth."user"`;
      if (!users.some(u => accountId(issuer,u.id) === recipient)) invalid();
    }
    if (invite) secret = code;
    // Use the explicit column for account invitations so writes fail closed before migration.
    if (editing && !uuid.test(get('id'))) invalid();
    const added = editing
      ? sql`UPDATE ss_passes c SET label=${code}, digest=${hash(code)}, benefit=b.id, days=b.days,
          email=${email||null}, notes=${notes}, max_uses=${uses},
          expires_at=coalesce(now()+${validity}::int*interval '1 day',c.expires_at)
          FROM ss_benefits b WHERE b.id=${benefit} AND c.id=${get('id')} AND c.kind='Cupom'
          AND c.archived_at IS NULL AND c.disabled_at IS NULL AND c.expires_at>now()
          AND (SELECT count(*) FROM ss_grants WHERE pass=c.id)<c.max_uses
          AND (SELECT count(*) FROM ss_grants WHERE pass=c.id)<=${uses}
          AND ((c.label=${code} AND c.benefit=b.id) OR NOT EXISTS (SELECT FROM ss_grants WHERE pass=c.id))
          RETURNING c.id`
      : recipient
      ? sql`INSERT INTO ss_passes(benefit,partner,recipient_account_id,kind,digest,label,email,notes,days,max_uses,expires_at)
          VALUES(null,null,${recipient},'Convite',${hash(code)},${'Convite '+code.slice(-6)},
            ${email||null},${notes},${days},${uses},now()+${validity}::int*interval '1 day') RETURNING id`
      : sql`INSERT INTO ss_passes(benefit,partner,kind,digest,label,email,notes,days,max_uses,expires_at)
          VALUES(${invite?null:benefit},${partner||null},${invite?'Convite':'Cupom'},${hash(code)},${invite?'Convite '+code.slice(-6):code},
            ${email||null},${notes},${invite?days:sql`(SELECT days FROM ss_benefits WHERE id=${benefit})`},${uses},now()+${validity}::int*interval '1 day') RETURNING id`;
    statement = sql`WITH added AS (${added})
      INSERT INTO ss_audit(actor,action,target) SELECT ${actor},${editing?'Cupom editado':invite?'Convite criado':'Cupom criado'},id FROM added RETURNING target`;
  } else if (action === 'redeem') {
    if (!/^[a-z0-9-]{6,48}$/i.test(get('code'))) invalid();
    const email = user.emailVerified ? user.email?.trim().toLowerCase() : null;
    statement = sql`WITH added AS (
      INSERT INTO ss_grants(pass,account_id,ends_at)
      SELECT c.id,${actor},CASE WHEN c.days>0 THEN now()+c.days*interval '1 day' END
      FROM ss_passes c LEFT JOIN ss_benefits b ON b.id=c.benefit LEFT JOIN ss_partners p ON p.id=c.partner
      WHERE c.digest=${hash(get('code'))} AND c.disabled_at IS NULL AND c.expires_at>now()
      AND ((to_jsonb(c)->>'recipient_account_id') IS NULL OR (to_jsonb(c)->>'recipient_account_id')=${actor})
      AND (c.email IS NULL OR c.email=${email||null})
      AND (SELECT count(*) FROM ss_grants WHERE pass=c.id)<c.max_uses
      AND NOT EXISTS (SELECT 1 FROM ss_pro_trials WHERE account_id=${actor} AND revoked_at IS NULL
        AND (ends_at>clock_timestamp() OR checkout_id IS NOT NULL AND subscription_id IS NULL))
      AND NOT EXISTS (SELECT 1 FROM ss_grants WHERE account_id=${actor}
        AND revoked_at IS NULL AND (ends_at IS NULL OR ends_at>now()))
      AND (c.partner IS NULL OR (SELECT count(*) FROM ss_grants g JOIN ss_passes x ON x.id=g.pass WHERE x.partner=p.id
        AND g.revoked_at IS NULL AND (g.ends_at IS NULL OR g.ends_at>now()))<p.capacity)
      ON CONFLICT DO NOTHING RETURNING id)
      INSERT INTO ss_audit(actor,action,target) SELECT ${actor},'Pro ativado',id FROM added RETURNING target`;
  } else if (action === 'deleteCoupon' || action === 'archiveCoupon') {
    const id = get('id');
    if (!uuid.test(id) || get('confirm') !== 'yes') invalid();
    const archive = action === 'archiveCoupon';
    const mutation = archive
      ? sql`UPDATE ss_passes SET archived_at=now(), disabled_at=coalesce(disabled_at,now())`
      : sql`DELETE FROM ss_passes`;
    statement = sql`WITH changed AS (
        ${mutation} WHERE id=${id} AND kind='Cupom' AND archived_at IS NULL
        AND (disabled_at IS NOT NULL OR expires_at<=now() OR max_uses<=(SELECT count(*) FROM ss_grants WHERE pass=${id}))
        AND EXISTS (SELECT FROM ss_grants WHERE pass=${id})=${archive} RETURNING id
      ), detached AS (UPDATE ss_partners SET coupon=NULL WHERE coupon IN (SELECT id FROM changed))
      INSERT INTO ss_audit(actor,action,target) SELECT ${actor},${archive?'Cupom arquivado':'Cupom excluído'},id FROM changed RETURNING target`;
  } else if (action === 'disable' || action === 'revoke') {
    const id = get('id');
    if (!uuid.test(id) || get('confirm') !== 'yes') invalid();
    statement = action === 'disable'
      ? sql`WITH changed AS (UPDATE ss_passes SET disabled_at=now() WHERE id=${id} AND disabled_at IS NULL RETURNING id)
          INSERT INTO ss_audit(actor,action,target) SELECT ${actor},'Resgate desativado',id FROM changed RETURNING target`
      : sql`WITH changed AS (UPDATE ss_grants SET revoked_at=now() WHERE id=${id} AND revoked_at IS NULL RETURNING id)
          INSERT INTO ss_audit(actor,action,target) SELECT ${actor},'Pro revogado',id FROM changed RETURNING target`;
  } else throw Error('Ação inválida');

  // Serializa as alterações de cotas e reavalia os limites após obter o bloqueio.
  const [, rows] = await sql.transaction([sql`SELECT pg_advisory_xact_lock(1952800, 3)`, statement],
    { isolationLevel: 'ReadCommitted' });
  if (!rows.length) throw Error('Indisponível');
  return { secret, id: rows[0].target };
}
