import { test } from 'node:test';
import assert from 'node:assert/strict';
import { savePromotion, findPromotion, listPromotions, updatePromotion, InvalidPromotion } from '../src/lib/stripe-promotions.ts';

test('cadastra o cupom e código no Stripe, reconhece repetição e permite desativar', async () => {
  for (const duration of ['once', 'forever']) {
    let row;
    let couponId;
    let created = 0;
    const stripe = {
      prices: { monthly: 'price_m', annual: 'price_a' },
      async request(path, method, body) {
        if (path.startsWith('prices/')) return { product: 'prod_streamer_space_pro' };
        if (path === 'coupons') {
          couponId = body.get('id');
          assert.equal(body.get('duration'), duration);
          assert.equal(body.get('percent_off'), '20');
          assert.deepEqual(body.getAll('applies_to[products][]'), ['prod_streamer_space_pro']);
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
    await savePromotion(stripe, form, 'create');
    await savePromotion(stripe, form, 'create');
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
    if (path.startsWith('prices/')) return { product:'prod_streamer_space_pro' };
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
    await assert.rejects(savePromotion(stripe,form,'create'),InvalidPromotion);
  }
  form.set('uses','1000');
  await savePromotion(stripe,form,'create');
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

test('edita desconto, duração, limite e código preservando resgates e recuperando falhas', async () => {
  const rows = [{ id:'promo_old', code:'HANNIBAL', active:true, customer:null, expires_at:null,
    max_redemptions:null, times_redeemed:199,
    metadata:{ ss_subscription_coupon:'1', ss_name:'Hannibal', ss_percent:'20', ss_duration:'once' } }];
  let fail = false;
  const stripe = { prices:{ monthly:'price_m' }, async request(path, method, body, key) {
    if (path.startsWith('prices/')) return { product:'prod_streamer_space_pro' };
    if (path==='coupons') return { id:body.get('id') };
    if (path.startsWith('promotion_codes?')) {
      const query = new URLSearchParams(path.split('?')[1]);
      return { data:rows.filter(r=>(!query.has('code') || query.get('code')===r.code) &&
        (!query.has('active') || r.active)), has_more:false };
    }
    const metadata = Object.fromEntries([...body ?? []].filter(([k])=>k.startsWith('metadata['))
      .map(([k,v])=>[k.slice(9,-1),v]));
    if (path==='promotion_codes') {
      assert.ok(key.startsWith('replace-'));
      if (fail) throw Error('Falha no Stripe');
      const row = { id:'promo_'+rows.length, code:body.get('code'), active:true, expires_at:null,
        max_redemptions:Number(body.get('max_redemptions')) || null, times_redeemed:0, metadata };
      rows.push(row);
      return row;
    }
    const row = rows.find(r=>path==='promotion_codes/'+r.id);
    if (body?.has('active')) {
      row.active = body.get('active')==='true';
      if (!row.active && row.id==='promo_old') row.times_redeemed++;
    }
    Object.assign(row.metadata,metadata);
    return structuredClone(row);
  }};
  const form = new URLSearchParams({ id:'promo_old', name:'Campanha', code:'HANNIBAL', percent:'50', duration:'forever', uses:'199' });
  const edit = () => savePromotion(stripe,form,'edit');
  await assert.rejects(edit,InvalidPromotion);
  assert.equal(rows[0].active,true);
  form.set('uses','1000');
  await edit();
  assert.equal(rows[1].max_redemptions,800);
  assert.equal(rows[1].metadata.ss_percent,'50');
  assert.equal(rows[1].metadata.ss_duration,'forever');
  assert.equal(await findPromotion(stripe,'HANNIBAL'),rows[1].id);
  await assert.rejects(edit,InvalidPromotion);
  rows[1].times_redeemed=3;
  form.set('id',rows[1].id);
  form.set('name','Novo nome');
  await edit();
  assert.equal(rows.length,2);
  assert.equal(rows[1].metadata.ss_name,'Novo nome');
  form.set('code','NOVO');
  form.set('uses','');
  fail=true;
  await assert.rejects(edit,/Falha no Stripe/);
  assert.equal(rows[1].active,true);
  fail=false;
  await edit();
  const visible = await listPromotions(stripe);
  assert.equal(visible.length,1);
  assert.equal(visible[0].used,203);
  assert.equal(visible[0].limit,null);
  assert.equal(visible[0].code,'NOVO');
  await assert.rejects(findPromotion(stripe,'HANNIBAL'),InvalidPromotion);
});

test('vínculo pelo cadastro não transfere um desconto de outro parceiro', async () => {
  const stripe = {
    async request(path, method) {
      assert.equal(path, 'promotion_codes/promo_1');
      assert.equal(method, undefined);
      return { active: true, metadata: { ss_subscription_coupon: '1', ss_partner: 'original' } };
    },
  };
  const form = new URLSearchParams({ id: 'promo_1', partner: 'outro' });
  await assert.rejects(savePromotion(stripe, form, 'link'), InvalidPromotion);
});
