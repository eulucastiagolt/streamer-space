import assert from 'node:assert/strict';
import { test } from 'node:test';
import { billing, billingAvailable, billingReference, localBilling, sellingPro } from '../src/lib/billing.ts';

const url = new URL('http://localhost:4321');
const back = url.origin + '/conta/faturamento/';
const checkoutUrl = 'https://checkout.stripe.com/c/pay/test';
const env = {
  STREAMER_BILLING_SANDBOX: 'true', STRIPE_SECRET_KEY: 'sk_test_fake',
  STRIPE_MONTHLY_PRICE_ID: 'price_month', STRIPE_ANNUAL_PRICE_ID: 'price_year',
};
const reference = billingReference('user');
const price = {
  id: 'price_year', livemode: false, active: true, currency: 'brl', unit_amount: 49900,
  recurring: { interval: 'year', interval_count: 1 },
};
const monthly = { ...price, id: 'price_month', unit_amount: 4990, recurring: { interval: 'month', interval_count: 1 } };
const session = {
  id: 'cs_test_order', livemode: false, client_reference_id: reference, mode: 'subscription',
  metadata: { streamer_price: price.id }, status: 'open', payment_status: 'unpaid', amount_total: 49900,
  currency: 'brl', success_url: back, url: checkoutUrl, subscription: null,
};
const subscription = {
  id: 'sub_mine', livemode: false, status: 'active', canceled_at: null, cancel_at_period_end: false,
  items: { has_more: false, data: [{ price, quantity: 1, current_period_end: 1830297600 }] },
};

test('Stripe exige ativação explícita, localhost, modo dev, chave de teste e preços distintos', () => {
  const disabled = { ...env, STREAMER_BILLING_SANDBOX: undefined };
  assert.equal(localBilling(url, true, env), true);
  assert.equal(localBilling(url, true, disabled), false);
  assert.throws(() => billing(url, true, 'user', disabled));
  assert.throws(() => billing(url, false, 'user', env));
  assert.throws(() => billing(new URL('https://localhost.example'), true, 'user', env));
  assert.throws(() => billing(url, true, 'user', { ...env, STRIPE_SECRET_KEY: 'sk_live_fake' }));
  assert.throws(() => billing(url, true, 'user', { ...env, STRIPE_ANNUAL_PRICE_ID: 'price_month' }));
});

test('reutiliza checkout, confirma assinatura da conta e permite nova tentativa após cancelar', async t => {
  let row;
  const keys = [];
  const expired = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const target = new URL(input);
    assert.equal(target.origin, 'https://api.stripe.com');
    if (target.pathname === '/v1/prices/price_year') return Response.json(price);
    if (target.pathname === '/v1/prices/price_month') return Response.json(monthly);
    if (target.pathname.endsWith('/expire')) {
      assert.equal(options.method, 'POST');
      assert.equal(target.pathname, '/v1/checkout/sessions/' + row.id + '/expire');
      assert.equal(row.status, 'open');
      expired.push(row.id);
      row = { ...row, status: 'expired', url: null };
      return Response.json(row);
    }
    if (target.pathname === '/v1/subscriptions/sub_mine') {
      assert.equal(options.method, 'DELETE');
      row = { ...row, subscription: { ...subscription, status: 'canceled' } };
      return Response.json(row.subscription);
    }
    assert.equal(target.pathname, '/v1/checkout/sessions');
    if (options.method === 'GET') {
      assert.equal(target.searchParams.get('expand[]'), 'data.subscription');
      if (!target.searchParams.has('starting_after')) {
        return Response.json({ data: [{ ...session, id: 'cs_test_other', client_reference_id: billingReference('other') }], has_more: true });
      }
      assert.equal(target.searchParams.get('starting_after'), 'cs_test_other');
      return Response.json({ data: row ? [row] : [], has_more: false });
    }
    assert.equal(options.body.get('mode'), 'subscription');
    assert.equal(options.body.get('allowed_payment_method_types[0]'), 'card');
    assert.equal(options.body.get('client_reference_id'), reference);
    const selected = options.body.get('line_items[0][price]') === price.id ? price : monthly;
    assert.equal(options.body.get('line_items[0][price]'), selected.id);
    assert.equal(options.body.get('success_url'), back);
    keys.push(options.headers['Idempotency-Key']);
    row = {
      ...session, id: 'cs_test_order' + keys.length, metadata: { streamer_price: selected.id },
      amount_total: selected.unit_amount,
    };
    return Response.json(row);
  });
  const client = billing(url, true, 'user', env);
  assert.deepEqual(await Promise.all([client.checkout('annual'), client.checkout('annual')]), [checkoutUrl, checkoutUrl]);
  assert.equal(keys.length, 1);
  assert.equal(await client.checkout('monthly'), checkoutUrl);
  assert.equal(await client.checkout('annual'), checkoutUrl);
  assert.deepEqual(expired, ['cs_test_order1', 'cs_test_order2']);
  row = { ...row, status: 'complete', payment_status: 'paid', subscription };
  const state = await client.status();
  assert.equal(state.active, 'annual');
  assert.equal(state.plans.find(item => item.plan === 'annual').active.currentPeriodEnd, new Date(1830297600000).toISOString());
  assert.equal(await client.checkout('monthly'), back);
  await assert.rejects(client.cancel('annual', 'sub_other'));
  await client.cancel('annual', subscription.id);
  assert.equal((await client.status()).active, undefined);
  assert.equal(await client.checkout('annual'), checkoutUrl);
  assert.equal(keys.length, 4);
  assert.equal(new Set(keys).size, 4);
});

test('bloqueia checkout externo, preço incorreto e confirmação sem assinatura de teste válida', async t => {
  let row = { ...session, url: 'https://example.org' };
  let configuredPrice = price;
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    if (new URL(input).pathname === '/v1/prices/price_year') return Response.json(configuredPrice);
    assert.equal(options.method, 'GET');
    return Response.json({ data: row ? [row] : [], has_more: false });
  });
  const client = billing(url, true, 'user', env);
  await assert.rejects(client.checkout('annual'), /Endereço de checkout inválido/);
  row = { ...session, status: 'complete', payment_status: 'paid', subscription: { ...subscription, livemode: true } };
  assert.equal((await client.status()).active, undefined);
  await assert.rejects(client.checkout('annual'), /Assinatura pendente/);
  row = { ...session, status: 'complete', payment_status: 'unpaid', subscription };
  assert.equal((await client.status()).active, undefined);
  row = undefined;
  configuredPrice = { ...price, recurring: { interval: 'month', interval_count: 1 } };
  await assert.rejects(client.checkout('annual'), /Preço da Stripe inválido/);
});

test('produção isola o cliente Stripe, mantém acesso ao suspender vendas e cancela só a renovação', async t => {
  const official = new URL('https://streamerspace.com.br');
  const account = 'a'.repeat(64);
  const ref = billingReference(account);
  const customer = 'cus_fixture';
  const liveEnv = {
    ...env, STREAMER_BILLING_LIVE: 'true', STRIPE_LIVE_SECRET_KEY: 'rk_live_fixture',
    STRIPE_LIVE_MONTHLY_PRICE_ID: monthly.id, STRIPE_LIVE_ANNUAL_PRICE_ID: price.id,
    STREAMER_ACCOUNTS_DATABASE_URL: 'postgresql://test:fixture@db.example.com/test',
  };
  const paused = { ...liveEnv, STREAMER_BILLING_LIVE: 'false' };
  assert.equal(sellingPro(url, false, liveEnv), false);
  assert.equal(sellingPro(new URL('https://preview.netlify.app'), false, liveEnv), false);
  assert.equal(sellingPro(official, false, { ...liveEnv, STRIPE_LIVE_SECRET_KEY: env.STRIPE_SECRET_KEY }), false);
  assert.equal(billingAvailable(official, false, paused), true);
  assert.equal(sellingPro(official, false, paused), false);
  assert.equal(sellingPro(official, false, liveEnv), true);

  let mapped;
  let row;
  const livePrice = { ...price, livemode: true };
  const renewal = Math.floor(Date.now() / 1000) + 86400;
  const active = {
    ...subscription, livemode: true,
    items: { has_more: false, data: [{ price: livePrice, quantity: 1, current_period_end: renewal }] },
  };
  const customerRows = value => Response.json({
    fields: [{ name: 'customer_id', dataTypeID: 25 }], rows: value ? [[value]] : [],
  });
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const target = new URL(input);
    if (target.origin === 'https://api.example.com') {
      const { query, params } = JSON.parse(options.body);
      assert.equal(params[0], account);
      if (query.includes('INSERT')) {
        assert.equal(params[1], customer);
        mapped = customer;
      }
      if (query.includes('ss_referrals')) return Response.json({fields:[], rows:[]});
      return customerRows(mapped);
    }
    assert.equal(target.origin, 'https://api.stripe.com');
    assert.equal(options.headers.Authorization, 'Bearer rk_live_fixture');
    if (target.pathname === '/v1/customers') {
      assert.equal(options.body.get('metadata[streamer_account]'), ref);
      return Response.json({ id: customer, livemode: true, metadata: { streamer_account: ref } });
    }
    if (target.pathname === '/v1/prices/price_year') return Response.json(livePrice);
    if (target.pathname === '/v1/subscriptions/sub_mine') {
      assert.equal(options.method, 'POST');
      assert.equal(options.body.get('cancel_at_period_end'), 'true');
      row.subscription = { ...active, cancel_at_period_end: true };
      return Response.json(row.subscription);
    }
    assert.equal(target.pathname, '/v1/checkout/sessions');
    if (options.method === 'GET') {
      assert.equal(target.searchParams.get('customer'), customer);
      return Response.json({ data: row ? [{ ...row, customer: 'cus_other' }, row] : [], has_more: false });
    }
    assert.equal(options.body.get('customer'), customer);
    row = {
      ...session, id: 'cs_live_fixture', livemode: true, customer, client_reference_id: ref,
      success_url: official.origin + '/conta/faturamento/',
    };
    return Response.json(row);
  });

  const client = billing(official, false, account, liveEnv);
  assert.equal((await client.status()).active, undefined);
  assert.equal(await client.checkout('annual'), checkoutUrl);
  assert.equal((await client.status()).open.plan, 'annual');
  row = { ...row, status: 'complete', payment_status: 'paid', subscription: active };
  await assert.rejects(client.cancel('annual', 'sub_other'));
  await client.cancel('annual', subscription.id);
  const subscriber = billing(official, false, account, paused);
  await assert.rejects(subscriber.checkout('monthly'), /Checkout indisponível/);
  const state = await subscriber.status();
  assert.equal(state.active, 'annual');
  assert.equal(state.plans.find(item => item.plan === 'annual').active.cancelsAtPeriodEnd, true);
});

test('aplica o cupom no checkout e reconhece a assinatura pelo subtotal', async t => {
  let row = session;
  let creations = 0;
  let expired = false;
  const promotion = 'promo_streamer';
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const target = new URL(input);
    if (target.pathname === '/v1/promotion_codes') {
      const code = target.searchParams.get('code');
      return Response.json({ has_more: false, data: code === 'STREAMER' ? [{
        id: promotion, active: true, code, customer: null, expires_at: null,
        max_redemptions: null, times_redeemed: 0, metadata: { ss_subscription_coupon: '1' },
      }] : [] });
    }
    if (target.pathname === '/v1/prices/price_year') return Response.json(price);
    if (target.pathname === '/v1/checkout/sessions/' + session.id + '/expire') {
      expired = true;
      row = { ...row, status: 'expired' };
      return Response.json(row);
    }
    assert.equal(target.pathname, '/v1/checkout/sessions');
    if (options.method === 'GET') return Response.json({ data: row ? [row] : [], has_more: false });
    creations++;
    assert.equal(options.body.get('discounts[0][promotion_code]'), promotion);
    assert.equal(options.body.get('metadata[ss_promotion]'), promotion);
    row = { ...session, id: 'cs_test_discount', metadata: { ...session.metadata, ss_promotion: promotion },
      amount_subtotal: price.unit_amount, amount_total: 39920 };
    return Response.json(row);
  });
  const client = billing(url, true, 'user', env);
  await assert.rejects(client.checkoutDetails('annual', undefined, 'INVALID'));
  assert.equal(expired, false);
  assert.equal((await client.checkoutDetails('annual', undefined, 'STREAMER')).url, checkoutUrl);
  assert.equal((await client.checkoutDetails('annual', undefined, 'STREAMER')).url, checkoutUrl);
  assert.equal(creations, 1);
  assert.equal(expired, true);
  row = { ...row, status: 'complete', payment_status: 'paid', subscription };
  assert.equal((await client.status()).active, 'annual');
});

test('reconhece assinantes que permanecem no preço antigo', async t => {
  const legacy = { ...price, id: 'price_legacy', unit_amount: 29900 };
  const row = { ...session, status: 'complete', payment_status: 'paid', amount_total: legacy.unit_amount,
    metadata: { streamer_price: legacy.id },
    subscription: { ...subscription, items: { has_more: false,
      data: [{ ...subscription.items.data[0], price: legacy }],
    } },
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [row], has_more: false }));
  const client = billing(url, true, 'user', { ...env, STRIPE_LEGACY_ANNUAL_PRICE_ID: legacy.id });
  assert.equal((await client.status()).plans.find(item => item.plan === 'annual').active.amount, 29900);
  assert.equal(await client.checkout('annual'), back);
});

test('congela a regra do parceiro na assinatura e não remunera a própria conta', async t=>{
  const previous=process.env.STREAMER_BENEFITS_DATABASE_URL;
  process.env.STREAMER_BENEFITS_DATABASE_URL='postgres://test:test@db.example.test/test';
  t.after(()=>{
    if (previous===undefined) delete process.env.STREAMER_BENEFITS_DATABASE_URL;
    else process.env.STREAMER_BENEFITS_DATABASE_URL=previous;
  });
  const partner='11111111-1111-1111-1111-111111111111';
  const promotion='promo_partner';
  let owner='partner';
  const bodies=[];
  t.mock.method(globalThis,'fetch',async(input,options)=>{
    const target=new URL(input);
    if(target.hostname!=='api.stripe.com') {
      assert.deepEqual(JSON.parse(options.body).params,[partner]);
      return Response.json({fields:['id','account_id','commission_bps','commission_recurring'].map((name,i)=>({
        name,dataTypeID:[25,25,23,16][i],
      })),rows:[[partner,owner,'1250','t']]});
    }
    if(target.pathname==='/v1/promotion_codes') return Response.json({has_more:false,data:[{
      id:promotion,code:'PARCEIRO',active:true,expires_at:null,max_redemptions:null,times_redeemed:0,
      metadata:{ss_subscription_coupon:'1',ss_partner:partner},
    }]});
    if(target.pathname==='/v1/prices/price_year') return Response.json(price);
    assert.equal(target.pathname,'/v1/checkout/sessions');
    if(options.method==='GET') return Response.json({data:[],has_more:false});
    bodies.push(options.body);
    return Response.json({...session,metadata:{...session.metadata,ss_promotion:promotion}});
  });
  const subscriber=billing(url,true,'user',env);
  await subscriber.checkoutDetails('annual',undefined,'PARCEIRO');
  owner='user';
  await subscriber.checkoutDetails('annual',undefined,'PARCEIRO');
  assert.equal(bodies[0].get('subscription_data[metadata][ss_partner]'),partner);
  assert.equal(bodies[0].get('subscription_data[metadata][ss_bps]'),'1250');
  assert.equal(bodies[0].get('subscription_data[metadata][ss_frequency]'),'recurring');
  assert.equal(bodies[1].has('subscription_data[metadata][ss_partner]'),false);
});

test('identifica quando o Stripe Connect ainda não foi habilitado pela plataforma', async t=>{
  const {stripeBilling,ConnectNotEnabled}=await import('../src/lib/billing.ts');
  const stripe=stripeBilling(url,true,env);
  t.mock.method(globalThis,'fetch',async()=>Response.json({
    error:{message:"You can only create new accounts if you've signed up for Connect"}
  },{status:400}));
  await assert.rejects(stripe.request('accounts','POST'),ConnectNotEnabled);
  await assert.rejects(stripe.request('account_links','POST'),/Falha na consulta/);
});

test('sandbox reconhece assinatura antiga concluída sem aceitar preço divergente ou novo checkout antigo', async t => {
  const client = billing(url, true, 'user', env);
  for (const [plan, configured, amount] of [['monthly', monthly, 2990], ['annual', price, 29900]]) {
    const old = { ...configured, unit_amount: amount };
    const item = { ...subscription.items.data[0], price: old };
    const row = { ...session, status: 'complete', payment_status: 'paid', amount_total: amount,
      metadata: { streamer_price: old.id }, subscription: { ...subscription, items: { has_more: false, data: [item] } } };
    const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [row], has_more: false }));
    const state = await client.status();
    assert.equal(state.active, plan);
    assert.equal(state.plans.find(entry => entry.plan === plan).active.amount, amount);
    item.price = configured;
    assert.equal((await client.status()).active, undefined);
    row.status = 'open';
    await assert.rejects(client.status(), /Checkout incompatível/);
    request.mock.restore();
  }
});
