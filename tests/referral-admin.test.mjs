import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { runInNewContext } from 'node:vm';

test('campanhas aceitam sessão administrativa válida após 15 minutos e rejeitam troca de conta e CSRF vencido', async () => {
  const code = buildSync({
    entryPoints: ['src/pages/api/account/referrals.ts'], bundle: true, write: false, platform: 'node', format: 'cjs',
    external: ['*/streamer-web-login','*/device-sessions','*/partnerships','*/billing','*/referrals'],
  }).outputFiles[0].text;
  let admin = true, writes = 0;
  const user = { id:'owner', emailVerified:true, authenticatedAt: Date.now()-3600000 };
  const module = {};
  runInNewContext(code, { module, Response, URLSearchParams, TextDecoder, require(path) {
    if (path === 'node:crypto') return {};
    return {
      currentWebAccount: async () => user, sameWebOrigin: () => true,
      isAdmin: async () => admin, deviceDb: () => async () => { writes++; return [{}]; },
    };
  }});
  const send = (action, owner='owner', csrf='valid') => module.exports.POST({
    session: { get: () => 'valid' },
    request: new Request('https://example.org/api/account/referrals', {
      method:'POST', headers:{'X-Session-Form':'1','X-Form-Account':owner},
      body:new URLSearchParams({action,csrf,name:'Teste',days:'5',id:'test'}),
    }),
  });
  for (const action of ['start','stop']) {
    assert.equal((await (await send(action)).json()).location,'/admin/afiliados/?indicacao=ok');
  }
  assert.equal((await send('start','other')).status,412);
  assert.equal((await send('start','owner','expired')).status,419);
  admin = false;
  assert.equal((await send('stop')).status,403);
  assert.equal(writes,2);
});
