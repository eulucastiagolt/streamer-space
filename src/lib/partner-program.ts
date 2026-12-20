import { neon } from '@neondatabase/serverless';
import type { stripeBilling } from './billing.ts';

type Stripe = ReturnType<typeof stripeBilling>;
type Partner = { id: string; name: string; commission_bps: number; commission_recurring:boolean; stripe_id: string | null };
const db = () => neon(process.env.STREAMER_BENEFITS_DATABASE_URL!);

export async function partnerForAccount(account: string, live: boolean) {
  if (!process.env.STREAMER_BENEFITS_DATABASE_URL) return null;
  const [row] = await db()`SELECT p.id,p.name,p.commission_bps,p.commission_recurring,c.stripe_id FROM ss_partners p
    LEFT JOIN ss_partner_connect c ON c.partner=p.id AND c.live=${live}
    WHERE p.account_id=${account} AND p.program_ended_at IS NULL`;
  return (row as Partner | undefined) ?? null;
}

export async function partnerById(id: string) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) return null;
  const [row] = await db()`SELECT id,account_id,commission_bps,commission_recurring FROM ss_partners WHERE id=${id} AND program_ended_at IS NULL`;
  return row;
}

export async function connectReady(stripe: Stripe, partner: Pick<Partner,"id"|"stripe_id">) {
  if (!partner.stripe_id) return false;
  const account = await stripe.request<{
    id:string; metadata:Record<string,string>; payouts_enabled:boolean; capabilities:{transfers?:string}
  }>('accounts/'+partner.stripe_id);
  if (account.id!==partner.stripe_id || account.metadata.ss_partner!==partner.id) throw Error('Conta incompatível');
  return account.payouts_enabled && account.capabilities.transfers==='active';
}

export async function onboarding(stripe: Stripe, account: string, origin: string, email: string) {
  const partner = await partnerForAccount(account,stripe.live);
  if (!partner) throw Error('Parceiro não encontrado');
  let id = partner.stripe_id;
  if (!id) {
    const created = await stripe.request<{id:string}>('v2/core/accounts','POST',{
      identity:{country:'BR'},dashboard:'express',contact_email:email,
      defaults:{responsibilities:{fees_collector:'application',losses_collector:'application'}},
      configuration:{merchant:{capabilities:{card_payments:{requested:true}}},recipient:{capabilities:{stripe_balance:{stripe_transfers:{requested:true}}}}},
      metadata:{ss_partner:partner.id},
    }, 'partner-br-v2-'+partner.id);
    const sql = db();
    await sql`INSERT INTO ss_partner_connect(partner,live,stripe_id)
      SELECT id,${stripe.live},${created.id} FROM ss_partners WHERE id=${partner.id} AND account_id=${account} AND program_ended_at IS NULL
      ON CONFLICT (partner,live) DO NOTHING`;
    id = (await partnerForAccount(account,stripe.live))?.stripe_id ?? null;
  }
  if (!id) throw Error('Conta indisponível');
  const back = origin+'/conta/parceiros/';
  const link = await stripe.request<{url:string}>('v2/core/account_links','POST',{
    account:id,use_case:{type:'account_onboarding',account_onboarding:{
      return_url:back,refresh_url:back+'?cadastro=expirado',
    }},
  });
  if (new URL(link.url).origin!=='https://connect.stripe.com') throw Error('Destino inválido');
  return link.url;
}
