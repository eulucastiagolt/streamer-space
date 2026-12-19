import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { deviceDb } from '../src/lib/device-sessions.ts';
import { affiliate, validCode, captureReferral, linkReferral, referralSummary, creditReferral, redeemDays, prepareReferral } from '../src/lib/referrals.ts';
import { billing, billingReference, InvalidReferral } from '../src/lib/billing.ts';

test('código compartilhável', () => {
  assert.ok(validCode('ABCDEF123456'));
  for (const code of ['', 'ABCDEF12345G', 'ABCDEF1234567', '../']) assert.ok(!validCode(code));
});

test('contas únicas, conversão Stripe, crédito e resgate concorrentes', {
  skip: process.env.TEST_REFERRALS !== 'yes'
}, async t => {
  assert.ok(new URL(process.env.STREAMER_ACCOUNTS_DATABASE_URL).hostname.startsWith('ep-autumn-hill-b6li8tz7-'));
  const sql = deviceDb();
  const [owner, buyer, other] = Array.from({ length:3 }, () => randomBytes(32).toString('hex'));
  let campaign;
  t.after(async () => {
    await sql`DELETE FROM ss_referrals WHERE buyer IN (${buyer},${other})`;
    await sql`DELETE FROM ss_affiliates WHERE account_id=${owner}`;
    if (campaign) await sql`DELETE FROM ss_referral_campaigns WHERE id=${campaign}`;
  });
  const {code} = await affiliate(owner);
  assert.equal((await affiliate(owner)).code, code);
  assert.equal(await linkReferral(owner, code), false);
  await captureReferral({get:()=>({value:code}),delete:()=>{}}, buyer);
  assert.equal(await linkReferral(buyer,code), false);
  assert.ok(await linkReferral(other,code.toLowerCase(),true));
  assert.equal((await referralSummary(owner)).invited, 2);
  const outside = await prepareReferral(other);
  assert.equal(outside,'none');
  await creditReferral(other,'cs_test_'+other,outside);
  assert.equal((await referralSummary(owner)).balance,0);
  [{id:campaign}] = await sql`INSERT INTO ss_referral_campaigns(name,days) VALUES ('Test',7) RETURNING id`;
  Object.assign(process.env,{STREAMER_BILLING_SANDBOX:'true',STRIPE_SECRET_KEY:'sk_test_mock',STRIPE_MONTHLY_PRICE_ID:'price_m',STRIPE_ANNUAL_PRICE_ID:'price_y'});
  const url = new URL('http://localhost:4321');
  const price = {id:'price_m', active:true, currency:'brl', livemode:false, unit_amount:4990, recurring:{interval:'month',interval_count:1}};
  const api = billing(url,true,buyer);
  const realFetch = globalThis.fetch;
  let row;
  t.mock.method(globalThis,'fetch',async (input,options) => {
    if (!String(input).startsWith('https://api.stripe.com/')) return realFetch(input,options);
    if (input.includes('/prices/')) return Response.json(price);
    if (options.method==='GET') return Response.json({data:row?[row]:[],has_more:false});
    assert.equal(options.body.get('metadata[ss_campaign]'),campaign);
    row = {id:'cs_test_'+buyer, status:'open', payment_status:'unpaid', client_reference_id:billingReference(buyer),
      metadata:{streamer_price:'price_m',ss_campaign:campaign},mode:'subscription',livemode:false,
      amount_total:4990,currency:'brl',success_url:url.origin+'/conta/faturamento/',url:'https://checkout.stripe.com/'};
    return Response.json(row);
  });
  await sql`DELETE FROM ss_referrals WHERE buyer=${buyer}`;
  await assert.rejects(api.checkoutDetails('monthly','invalid'), InvalidReferral);
  assert.equal(row, undefined);
  await api.checkoutDetails('monthly',code);
  assert.equal((await referralSummary(owner)).invited,2);
  await api.status();
  assert.equal((await referralSummary(owner)).paid,1);
  await sql`UPDATE ss_referral_campaigns SET stopped_at=now() WHERE id=${campaign}`;
  Object.assign(row,{status:'complete',payment_status:'paid',subscription:{id:'sub_test',livemode:false,status:'active',
    items:{has_more:false,data:[{price,quantity:1,current_period_end:1900000000}]}}});
  await Promise.all([api.status(),api.status()]);
  assert.deepEqual(await referralSummary(owner),{invited:2,paid:2,balance:7,earned:7});
  assert.equal((await Promise.all([redeemDays(owner),redeemDays(owner)])).filter(Boolean).length,1);
  assert.equal((await referralSummary(owner)).balance,0);
  assert.ok(new Date((await affiliate(owner)).pro_until)>new Date());
});
