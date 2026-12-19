import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { buildSync } from 'esbuild';

const script = buildSync({
  entryPoints: ['src/lib/session-forms.ts'], bundle: true, write: false,
}).outputFiles[0].text;

test('partner action field does not override the form endpoint', async () => {
  const location = new URL('https://example.org/admin/parceiros/cadastro/');
  const message = {};
  const requests = [];
  let listener;
  class Form {
    action = { value: 'partner' };
    hasAttribute() { return true; }
    getAttribute(key) { return key === 'action' ? this.endpoint : null; }
    closest() { return null; }
    querySelector(key) { return key === '[data-session-feedback]' ? message : null; }
    setAttribute() {}
    removeAttribute() {}
  }
  runInNewContext(script, {
    URL, URLSearchParams, location, HTMLFormElement: Form,
    document: { baseURI: location.href, addEventListener(_, fn) { listener = fn; } },
    FormData: class extends URLSearchParams {
      constructor(form) { super({ action: form.action.value }); }
    },
    fetch: async (url, options) => {
      requests.push({ url: url.href, ...options });
      return new Response('ok', { status: 400 });
    },
  });
  const target = new Form();
  for (const endpoint of ['https://other.example/', 'http://[', '', '/api/account/benefits']) {
    target.endpoint = endpoint;
    listener({ target, preventDefault() {} });
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://example.org/api/account/benefits');
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].body.get('action'), 'partner');
});

test('the apply button does not shadow the shared checkout form endpoint', async () => {
  const checkoutScript = buildSync({
    entryPoints: ['src/lib/subscribe-form.ts'], bundle: true, write: false,
  }).outputFiles[0].text;
  const location = new URL('https://example.org/conta/faturamento/');
  const status = {};
  const requests = [];
  const visited = [];
  const attributes = new Set();
  let listener;
  class Button {
    constructor(name, value) {
      this.name = name;
      this.value = value;
    }
  }
  const apply = new Button('action', 'applyCoupon');
  const monthly = new Button('plan', 'monthly');
  const annual = new Button('plan', 'annual');
  const form = {
    action: apply,
    elements: [apply, monthly, annual],
    getAttribute: key => key === 'action' ? '/api/account/subscribe' : null,
    hasAttribute: key => attributes.has(key),
    setAttribute: key => attributes.add(key),
    removeAttribute: key => attributes.delete(key),
    closest: () => null,
    querySelector: () => status,
    addEventListener: (_, fn) => { listener = fn; },
  };
  runInNewContext(checkoutScript, {
    URL, location, HTMLButtonElement: Button,
    document: {
      baseURI: location.href,
      querySelector: () => form,
      createElement: () => ({ click() { visited.push(this.href); } }),
    },
    FormData: class extends URLSearchParams {
      constructor(_, button) { super({ plan: button.value, coupon: 'EUCAVALO', referral: 'ABCDEF123456' }); }
    },
    fetch: async (url, options) => {
      requests.push([url.href, Object.fromEntries(options.body)]);
      return Response.json({ location: 'https://checkout.stripe.com/c/pay/fixture' });
    },
  });
  await listener({ submitter: apply, preventDefault: () => assert.fail('apply uses its own endpoint') });
  for (const submitter of [monthly, annual]) {
    await listener({ submitter, preventDefault() {} });
  }
  assert.deepEqual(requests, ['monthly', 'annual'].map(plan => [
    'https://example.org/api/account/subscribe', { plan, coupon: 'EUCAVALO', referral: 'ABCDEF123456' },
  ]));
  assert.equal(visited.length, 2);
});
