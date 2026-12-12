import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adminBilling,reconcile} from '../src/lib/admin-billing.ts';
import {billingReference} from '../src/lib/test-billing.ts';

const accounts=[{id:'abc',display_name:'Ana'}];
const env={ABACATE_MONTHLY_ID:'prod_m'};
const order={id:'checkout',externalId:billingReference('abc','monthly'),amount:2990,
  devMode:true,status:'PENDING',items:[{id:'prod_m',quantity:1}]};
const read=(orders,subs=[])=>reconcile(accounts,orders,subs,env,Date.parse('2026-12-12T02:00:00Z'));

test('preserva checkout sem atribuí-lo a uma conta diferente',()=>{
  const [row]=read([{...order,externalId:billingReference('outra','monthly')}]);
  assert.equal(row.account,undefined);
  assert.equal(row.name,'Conta não vinculada');
  assert.equal(row.state,'Pendente');
});

test('vencimento considera o fim do dia de São Paulo e não transforma pendência em atraso',()=>{
  assert.deepEqual(read([order,{...order,dueDate:'2026-12-11'},{...order,dueDate:'2026-12-10'},
    {...order,status:'PAID',dueDate:'2026-12-10'}]).map(r=>r.state),['Pendente','Pendente','Em atraso','Pago']);
});
test('separa checkout pago da situação da assinatura e ignora produtos e ambientes externos',()=>{
  const sub={id:'sub',checkoutId:'checkout',status:'PAST_DUE',devMode:true,amount:2990};
  const rows=read([{...order,status:'PAID'},{...order,devMode:false},{...order,items:[]}],
    [sub,{...sub,devMode:false},{...sub,checkoutId:'outro'}]);
  assert.deepEqual(rows.map(r=>[r.name,r.state]),[['Ana','Pago'],['Ana','Em atraso']]);
});
test('bloqueia consulta sem administrador e fora do ambiente local',async()=>{
  await assert.rejects(adminBilling({id:''},new URL('http://localhost'),true,[]),/restrito/);
  await assert.rejects(adminBilling({id:process.env.STREAMER_ADMIN_ACCOUNT_ID},new URL('https://example.org'),false,[]),/restrito/);
});
