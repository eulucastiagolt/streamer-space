import { createHmac, timingSafeEqual } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import type { stripeBilling } from './billing.ts';
import { connectReady } from './partner-program.ts';

type Stripe = ReturnType<typeof stripeBilling>;
const db = () => neon(process.env.STREAMER_BENEFITS_DATABASE_URL!);
type Invoice = {
  id:string; status:string; livemode:boolean; billing_reason:string; amount_paid:number; currency:string;
  status_transitions?:{paid_at?:number|null};
  parent?:{ subscription_details?:{ metadata?:Record<string,string> } };
};
type Charge = {
  id:string; livemode:boolean; paid:boolean; captured:boolean; disputed:boolean; amount_refunded:number;
  amount:number; currency:string; balance_transaction:{net:number; currency:string; source:string} | null;
};
type Transfer = { id:string; amount:number; destination:string; source_transaction:string; currency:string; amount_reversed:number };

export function signedEvent(body:string, signature:string, secret:string) {
  const fields = signature.split(',');
  const time = fields.find(v=>v.startsWith('t='))?.slice(2);
  if (!secret || !time || !/^\d+$/.test(time) || Math.abs(Date.now()/1000-Number(time))>300) return;
  const expected = createHmac('sha256',secret).update(time+'.'+body).digest();
  if (fields.some(v=>/^v1=[a-f0-9]{64}$/.test(v) && timingSafeEqual(expected,Buffer.from(v.slice(3),'hex')))) {
    return JSON.parse(body);
  }
}

export function invoiceCommission(invoice:Invoice) {
  const meta = invoice.parent?.subscription_details?.metadata;
  if (!meta?.ss_partner || invoice.status!=='paid' || invoice.currency!=='brl' || invoice.amount_paid<=0) return;
  if (invoice.billing_reason!=='subscription_create' &&
      !(invoice.billing_reason==='subscription_cycle' && meta.ss_frequency==='recurring')) return;
  const bps = Number(meta.ss_bps);
  if (!Number.isInteger(bps) || bps<1 || bps>10000 || !/^promo_[a-zA-Z0-9]+$/.test(meta.ss_promotion)) return;
  return {partner:meta.ss_partner,bps};
}

export async function recordCommission(stripe:Stripe, type:string, object:{id:string;charge?:string}) {
  const sql = db();
  if (type==='charge.refunded' || type==='charge.dispute.created') {
    const charge = type==='charge.refunded' ? object.id : object.charge;
    if (charge) await sql`UPDATE ss_partner_commissions SET state='review'
      WHERE live=${stripe.live} AND charge=${charge}`;
    return;
  }
  if (type!=='invoice.paid' || !/^in_[a-zA-Z0-9]+$/.test(object.id)) return;
  const invoice = await stripe.request<Invoice>('invoices/'+object.id);
  const rule = invoiceCommission(invoice);
  if (!rule || invoice.livemode!==stripe.live) return;
  await sql`INSERT INTO ss_partner_commissions(live,invoice,partner,bps)
    SELECT ${stripe.live},${invoice.id},id,${rule.bps} FROM ss_partners
    CROSS JOIN (SELECT to_timestamp(${invoice.status_transitions?.paid_at ?? null}::double precision) AS paid_at) payment
    WHERE id=${rule.partner} AND (program_ended_at IS NULL OR paid_at < date_trunc('second',program_ended_at))
      AND (program_pauses='{}' OR NOT (program_pauses @> paid_at))
    ON CONFLICT DO NOTHING`;
}

export function commissionAmount(net:number,bps:number) {
  if (!Number.isSafeInteger(net) || !Number.isInteger(bps) || bps<1 || bps>10000) throw Error('Valor inválido');
  return Math.max(0,Math.round(net*bps/10000));
}

export async function settleCommission(stripe:Stripe, invoice:string) {
  const sql = db();
  const [row] = await sql`UPDATE ss_partner_commissions s SET checked_at=now()
    FROM ss_partner_connect c WHERE s.invoice=${invoice} AND s.live=${stripe.live}
    AND s.state='pending' AND (s.checked_at IS NULL OR s.checked_at<now()-interval '5 minutes')
    AND c.partner=s.partner AND c.live=s.live RETURNING s.*,c.stripe_id`;
  if (!row) return;
  const {data,has_more} = await stripe.request<{data:{amount_paid:number;payment:{payment_intent?:string}}[];has_more:boolean}>(
    'invoice_payments?status=paid&invoice='+invoice);
  const intent = data[0]?.payment.payment_intent;
  if (has_more || data.length!==1 || !intent || !/^pi_[a-zA-Z0-9]+$/.test(intent)) throw Error('Pagamento não identificado');
  const {latest_charge:charge} = await stripe.request<{latest_charge:Charge}>(
    'payment_intents/'+intent+'?expand[]=latest_charge.balance_transaction');
  const balance = charge?.balance_transaction;
  if (!balance) return;
  if (!charge.paid || !charge.captured || charge.livemode!==stripe.live || balance.currency!=='brl' ||
      charge.currency!=='brl' || charge.amount!==data[0].amount_paid || balance.source!==charge.id ||
      charge.disputed || charge.amount_refunded || (row.charge && row.charge!==charge.id)) {
    await sql`UPDATE ss_partner_commissions SET state='review' WHERE invoice=${invoice} AND live=${stripe.live}`;
    return;
  }
  const amount = commissionAmount(balance.net,row.bps);
  const [saved] = await sql`UPDATE ss_partner_commissions SET net=${balance.net},amount=${amount},charge=${charge.id},
    state=${amount ? 'pending':'skipped'} WHERE invoice=${invoice} AND live=${stripe.live}
    AND state='pending' AND (amount IS NULL OR amount=${amount}) RETURNING invoice`;
  if (!saved || !amount || !await connectReady(stripe,{id:row.partner,stripe_id:row.stripe_id})) return;
  const group = 'ss_commission_'+invoice;
  const existing = await stripe.request<{data:Transfer[]}>('transfers?transfer_group='+group);
  if (existing.data.length>1) throw Error('Repasses duplicados');
  const transfer = existing.data[0] ?? await stripe.request<Transfer>('transfers','POST',new URLSearchParams({
    amount:String(amount),currency:'brl',destination:row.stripe_id,source_transaction:charge.id,
    transfer_group:group,'metadata[ss_invoice]':invoice,'metadata[ss_partner]':row.partner,
  }),group);
  if (transfer.amount!==amount || transfer.destination!==row.stripe_id || transfer.currency!=='brl' ||
      transfer.source_transaction!==charge.id || transfer.amount_reversed!==0) throw Error('Repasse divergente');
  await sql`UPDATE ss_partner_commissions SET transfer=${transfer.id},
    state=CASE WHEN state='review' THEN 'review' ELSE 'paid' END
    WHERE invoice=${invoice} AND live=${stripe.live}`;
}

export async function pendingCommissions(live:boolean) {
  return db()`SELECT invoice FROM ss_partner_commissions s JOIN ss_partner_connect c USING(partner,live)
    WHERE live=${live} AND state='pending' AND (checked_at IS NULL OR checked_at<now()-interval '5 minutes')
    ORDER BY checked_at NULLS FIRST,created_at LIMIT 5`;
}
