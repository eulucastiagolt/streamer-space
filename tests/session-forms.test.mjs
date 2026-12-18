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
