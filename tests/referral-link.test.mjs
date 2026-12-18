import test from 'node:test';
import assert from 'node:assert/strict';
import { referralLink, referralParam } from '../src/lib/referral-link.ts';

test('link de afiliado e parâmetros de campanha independentes', () => {
  const code = '05AB16933BC3';
  const link = new URL(referralLink('http://localhost:4321',code));
  assert.equal(link.pathname,'/');
  assert.equal(link.search,'?ref='+code);
  assert.equal(referralParam(link),code);
  const page = new URL('/blog/?utm_campaign=teste&ref=05ab16933bc3#inicio',link);
  assert.equal(referralParam(page),code);
  assert.equal(page.search,'?utm_campaign=teste&ref=05ab16933bc3');
  for (const q of ['','?ref=123','?ref=../','?ref='+code+'&ref='+code,'?utm_source='+code])
    assert.equal(referralParam(new URL('/'+q,link)),null);
});
