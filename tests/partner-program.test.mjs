import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { signedEvent, invoiceCommission, commissionAmount, recordCommission, pendingCommissions, settleCommission } from '../src/lib/partner-commissions.ts';
import { change } from '../src/lib/partnerships.ts';
import { onboarding, partnerById, partnerForAccount } from '../src/lib/partner-program.ts';

const partner='11111111-1111-1111-1111-111111111111';
const metadata={ss_partner:partner,ss_frequency:'first',ss_bps:'1000',ss_promotion:'promo_x'};
const invoice={id:'in_x',currency:'brl',amount_paid:3992,status:'paid',livemode:false,
  billing_reason:'subscription_create',parent:{subscription_details:{metadata}}};

test('assinatura do webhook, frequência e arredondamento sobre o líquido',()=>{
  const body=JSON.stringify(invoice);
  const sign=t=>'t='+t+',v1='+createHmac('sha256','secret').update(t+'.'+body).digest('hex');
  const now=Math.floor(Date.now()/1000);
  assert.deepEqual(signedEvent(body,sign(now),'secret'),invoice);
  assert.equal(signedEvent(body+' ',sign(now),'secret'),undefined);
  assert.equal(signedEvent(body,sign(now-360),'secret'),undefined);
  assert.equal(commissionAmount(3795,1000),380);
  assert.equal(commissionAmount(-1,1000),0);
  const renewal={...invoice,billing_reason:'subscription_cycle'};
  assert.equal(invoiceCommission(renewal),undefined);
  assert.equal(invoiceCommission({...renewal,parent:{subscription_details:{metadata:{...metadata,ss_frequency:'recurring'}}}}).bps,1000);
  assert.equal(invoiceCommission({...invoice,status:'open'}),undefined);
  assert.equal(invoiceCommission({...invoice,billing_reason:'subscription_update'}),undefined);
});

test('cadastro e repasse único após verificação, com isolamento por ambiente e revisão de reembolso',async t=>{
  const db=await PGlite.create({serializers:{16:String}});
  t.after(()=>db.close());
  const previous=process.env.STREAMER_BENEFITS_DATABASE_URL;
  t.after(()=>{
    if (previous===undefined) delete process.env.STREAMER_BENEFITS_DATABASE_URL;
    else process.env.STREAMER_BENEFITS_DATABASE_URL=previous;
  });
  process.env.STREAMER_BENEFITS_DATABASE_URL='postgres://test:test@db.example.test/test';
  t.mock.method(globalThis,'fetch',async (_,init)=>{
    const payload=JSON.parse(init.body);
    const execute=async ({query,params})=>{
      if(query.includes('pg_advisory_xact_lock')) return {fields:[],rows:[]};
      const result=await db.query(query,params);
      return {fields:result.fields,rows:result.rows.map(row=>result.fields.map(({name})=>{
        const v=row[name];
        return v===null ? null : v===true ? 't' : v===false ? 'f' : String(v);
      }))};
    };
    return Response.json(payload.queries ? {results:await Promise.all(payload.queries.map(execute))} : await execute(payload));
  });
  for (const name of ['003-partnerships','032-partner-program','033-end-partner-program','034-reactivate-partner','034-reactivate-partner']) {
    await db.exec(await readFile(new URL('../db/migrations/'+name+'.sql',import.meta.url),'utf8'));
  }
  const account='a'.repeat(64);
  await db.query("INSERT INTO ss_partners(id,name,kind,capacity,account_id) VALUES($1,'Parceiro','Streamer',1,$2)",[partner,account]);
  let ready=false;
  const transfers=[];
  const stripe={live:false,async request(path,method,body,key){
    if(path==='v2/core/accounts') {
      assert.equal(body.contact_email,'partner@example.org');
      assert.equal(body.configuration.merchant.capabilities.card_payments.requested,true);
      assert.equal(body.configuration.recipient.capabilities.stripe_balance.stripe_transfers.requested,true);
      return {id:'acct_x'};
    }
    if(path==='v2/core/account_links') return {url:'https://connect.stripe.com/setup/x'};
    if(path==='accounts/acct_x') return {id:'acct_x',metadata,payouts_enabled:ready,capabilities:{transfers:'active'}};
    if(path==='invoices/in_x') return invoice;
    if(path.startsWith('invoice_payments?')) return {data:[{amount_paid:3992,payment:{payment_intent:'pi_x'}}]};
    if(path.startsWith('payment_intents/pi_x?')) return {latest_charge:{id:'ch_x',amount:3992,livemode:false,
      paid:true,captured:true,currency:'brl',amount_refunded:0,disputed:false,balance_transaction:{source:'ch_x',net:3795,currency:'brl'}}};
    if(path.startsWith('transfers?')) return {data:transfers};
    assert.equal(path,'transfers');
    assert.equal(key,'ss_commission_in_x');
    assert.equal(body.get('amount'),'380');
    assert.equal(body.get('destination'),'acct_x');
    transfers.push({id:'tr_x',...Object.fromEntries(body),amount:380,amount_reversed:0});
    throw Error('Resposta interrompida');
  }};
  assert.equal((await partnerForAccount(account,false)).commission_bps,1000);
  await assert.rejects(onboarding(stripe,'b'.repeat(64),'https://example.org','partner@example.org'));
  await recordCommission(stripe,'invoice.paid',invoice);
  await recordCommission(stripe,'invoice.paid',invoice);
  assert.equal((await pendingCommissions(false)).length,0);
  await onboarding(stripe,account,'https://example.org','partner@example.org');
  assert.equal((await partnerForAccount(account,true)).stripe_id,null);
  assert.equal((await pendingCommissions(false)).length,1);
  const run=()=>settleCommission(stripe,'in_x');
  await db.exec("CREATE TABLE ss_admins(account_id text)");
  const admin={id:'b'.repeat(64),emailVerified:true};
  const form=new FormData();
  form.set('action','endPartnerProgram');
  form.set('id',partner);
  await assert.rejects(change(admin,form),/Acesso negado/);
  await db.query('INSERT INTO ss_admins VALUES ($1)',[admin.id]);
  await assert.rejects(change(admin,form),/Dados inválidos/);
  form.set('confirm','yes');
  await change(admin,form);
  await assert.rejects(change(admin,form),/Indisponível/);
  assert.equal(await partnerForAccount(account,false),null);
  assert.equal(await partnerById(partner),undefined);
  await assert.rejects(onboarding(stripe,account,'https://example.org','partner@example.org'),/Parceiro não encontrado/);
  await run();
  assert.equal(transfers.length,0);
  ready=true;
  const retry=()=>db.exec('UPDATE ss_partner_commissions SET checked_at=NULL');
  await retry();
  await assert.rejects(run(),/interrompida/);
  await retry();
  await Promise.all([run(),run()]);
  const state=async()=>(await db.query('SELECT state FROM ss_partner_commissions')).rows[0].state;
  assert.equal(await state(),'paid');
  assert.equal(transfers.length,1);
  await recordCommission(stripe,'charge.refunded',{id:'ch_x'});
  assert.equal(await state(),'review');
  const notify=async(id,paid_at)=>{
    const renewal={...invoice,id,status_transitions:{paid_at},billing_reason:'subscription_cycle',
      parent:{subscription_details:{metadata:{...metadata,ss_frequency:'recurring'}}}};
    await recordCommission({live:false,request:async()=>renewal},'invoice.paid',renewal);
  };
  const now=Math.floor(Date.now()/1000);
  await notify('in_before',100);
  await notify('in_after',now+60);
  await db.exec("UPDATE ss_partners SET program_ended_at=now()-interval '1 hour'");
  form.set('action','reactivatePartner');
  form.set('commission','101');
  await assert.rejects(change(admin,form),/Dados inválidos/);
  form.set('commission','12.5');
  await change(admin,form);
  await assert.rejects(change(admin,form),/Indisponível/);
  assert.equal((await partnerForAccount(account,false)).stripe_id,'acct_x');
  assert.equal((await partnerById(partner)).commission_bps,1250);
  await notify('in_late',now-120);
  await notify('in_resumed',now+60);
  assert.deepEqual((await db.query('SELECT invoice FROM ss_partner_commissions ORDER BY invoice')).rows,
    [{invoice:'in_before'},{invoice:'in_resumed'},{invoice:'in_x'}]);
});
