import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPromotion, findPromotion, listPromotions, updatePromotion, InvalidPromotion } from '../src/lib/stripe-promotions.ts';

test('cadastra o cupom e código no Stripe, reconhece repetição e permite desativar', async () => {
  for (const duration of ['once', 'forever']) {
    let row;
    let couponId;
    let created = 0;
    const stripe = {
      prices: { monthly: 'price_m', annual: 'price_a' },
      async request(path, method, body) {
        if (path.startsWith('prices/')) return { product: 'prod_Pro' };
        if (path === 'coupons') {
          couponId = body.get('id');
          assert.equal(body.get('duration'), duration);
          assert.equal(body.get('percent_off'), '20');
          assert.deepEqual(body.getAll('applies_to[products][]'), ['prod_Pro']);
          return { id: couponId };
        }
        if (path === 'promotion_codes' && method === 'POST') {
          assert.equal(body.get('promotion[coupon]'), couponId);
          created++;
          row = { id: 'promo_1', code: body.get('code'), active: true, customer: null,
            expires_at: null, max_redemptions: null, times_redeemed: 0,
            metadata: Object.fromEntries([...body].filter(([key]) => key.startsWith('metadata['))
              .map(([key, value]) => [key.slice(9, -1), value])),
          };
          return row;
        }
        if (path === 'promotion_codes/promo_1') {
          if (method === 'POST') row.active = body.get('active') === 'true';
          return row;
        }
        assert.match(path, /^promotion_codes\?/);
        const active = new URLSearchParams(path.split('?')[1]).get('active');
        return { data: row && (!active || row.active) ? [row] : [], has_more: false };
      },
    };
    const form = new URLSearchParams();
    for (const [key, value] of Object.entries({ code: 'Creator20', name: 'Streamer', percent: '20', duration })) form.set(key, value);
    await createPromotion(stripe, form);
    await createPromotion(stripe, form);
    assert.equal(created, 1);
    assert.equal((await listPromotions(stripe))[0].code, 'CREATOR20');
    assert.equal(await findPromotion(stripe, 'CREATOR20'), 'promo_1');
    await updatePromotion(stripe, 'promo_1', 'disable');
    await assert.rejects(findPromotion(stripe, 'CREATOR20'), InvalidPromotion);
  }
});

test('limita a campanha de inauguração, edita o nome e arquiva apenas após desativação', async () => {
  const row = { id:'promo_launch', code:'INAUGURACAO', active:true, expires_at:null, times_redeemed:999,
    metadata:{ ss_subscription_coupon:'1' } };
  let created = false;
  const stripe = { prices:{ monthly:'price_m' }, async request(path, method, body) {
    if (path.startsWith('prices/')) return { product:'prod_Pro' };
    if (path==='coupons') return assert.equal(body.get('percent_off'),'50');
    if (path==='promotion_codes') {
      row.max_redemptions = Number(body.get('max_redemptions'));
      created = true;
      return row;
    }
    if (path==='promotion_codes/promo_launch') {
      if (body?.has('metadata[ss_name]')) row.metadata.ss_name = body.get('metadata[ss_name]');
      if (body?.has('metadata[ss_archived]')) row.metadata.ss_archived = body.get('metadata[ss_archived]');
      return row;
    }
    return { data:created ? [row] : [], has_more:false };
  }};
  const form = new URLSearchParams({ code:row.code, name:'Inauguração', duration:'once', percent:'50' });
  for (const uses of ['0','-1','1.5','abc']) {
    form.set('uses',uses);
    await assert.rejects(createPromotion(stripe,form),InvalidPromotion);
  }
  form.set('uses','1000');
  await createPromotion(stripe,form);
  assert.equal(row.max_redemptions,1000);
  assert.equal(await findPromotion(stripe,row.code),row.id);
  await updatePromotion(stripe,row.id,'rename','Lançamento');
  assert.equal(row.metadata.ss_name,'Lançamento');
  await assert.rejects(updatePromotion(stripe,row.id,'archive'),InvalidPromotion);
  row.times_redeemed++;
  await assert.rejects(findPromotion(stripe,row.code),InvalidPromotion);
  row.active=false;
  await updatePromotion(stripe,row.id,'archive');
  assert.deepEqual(await listPromotions(stripe),[]);
});
