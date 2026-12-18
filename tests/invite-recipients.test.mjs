import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const code = buildSync({
  entryPoints: ['src/lib/partnerships.ts'], bundle: true, write: false, platform: 'node', format: 'cjs',
  external: ['@neondatabase/serverless','*/agencies.ts','*/streamer-account.ts'],
}).outputFiles[0].text;
const nativeRequire = createRequire(import.meta.url);
const admin = { id: 'a'.repeat(64), emailVerified: true };
const account = 'b'.repeat(64);
const partner = '11111111-1111-1111-1111-111111111111';

function fixture() {
  const writes = [];
  const module = {};
  const sql = (parts, ...params) => ({ query: parts.join('?'), params });
  sql.transaction = async ([lock, statement]) => {
    assert.match(lock.query, /pg_advisory_xact_lock/);
    writes.push(statement.params[0]?.query ? statement.params[0] : statement);
    return [[], [{ target: 'saved' }]];
  };
  const benefits = (parts, ...params) => {
    const statement = sql(parts, ...params);
    return statement.query.includes('FROM public.ss_admins')
      ? Promise.resolve(params[0] === admin.id ? [{ ok: 1 }] : [])
      : statement;
  };
  benefits.transaction = sql.transaction;
  runInNewContext(code, { module, console, process: { env: {
    STREAMER_ACCOUNTS_DATABASE_URL:'accounts', STREAMER_BENEFITS_DATABASE_URL:'benefits',
  } }, require(path) {
    if (path === '@neondatabase/serverless') return { neon: connection => connection === 'accounts'
      ? async (parts) => {
        assert.match(parts.join('?'), /neon_auth\."user"/);
        return [{ id: 'selected' }];
      } : benefits };
    if (path.endsWith('streamer-account.ts')) return { webAccountIssuer:()=> 'issuer',
      accountId: (issuer, id) => issuer === 'issuer' && id === 'selected' ? account : null };
    if (path.endsWith('agencies.ts')) return { agencyBenefit:async()=>null };
    return nativeRequire(path);
  } });
  const run = (values, who=admin) => {
    const form = new FormData();
    for (const [key,value] of Object.entries(values)) form.set(key,value);
    return module.exports.change(who,form);
  };
  return { writes, run };
}

const invite = { action:'invite', days:'30', validity:'30' };
test('convite para conta existente não vincula parceiro e guarda o destinatário', async () => {
  const { writes, run } = fixture();
  const result = await run({ ...invite, recipient:'account:'+account });
  assert.match(result.secret, /^[a-f0-9]{48}$/);
  assert.match(writes[0].query, /INSERT INTO ss_passes\(benefit,partner,recipient_account_id/);
  assert.equal(writes[0].params[0], account);
  assert.match(writes[0].query, /VALUES\(null,null,\?,'Convite'/);
  for (const fields of [{}, {recipient:'account:'+'d'.repeat(64)}, {recipient:'partner:invalid'},
    {recipient:'account:'+account,partner}]) {
    await assert.rejects(run({ ...invite,...fields }), /Dados inválidos/);
  }
  await assert.rejects(run({ ...invite, recipient:'account:'+account },{ id:account,emailVerified:true }), /Acesso negado/);
  assert.equal(writes.length,1);
});

test('convites de parceiro mantêm o vínculo e o filtro de e-mail', async () => {
  const { writes, run } = fixture();
  await run({ ...invite, recipient:'partner:'+partner, email:' PESSOA@example.org ' });
  await run({ ...invite, partner });
  assert.doesNotMatch(writes[0].query,/recipient_account_id/);
  assert.deepEqual(writes[0].params.slice(0,3), [null,partner,'Convite']);
  assert.equal(writes[0].params[5], 'pessoa@example.org');
  assert.deepEqual(writes[1].params.slice(0,3), [null,partner,'Convite']);
});

test('resgate usa a conta autenticada e preserva limites e revogação', async () => {
  const { writes, run } = fixture();
  await run({action:'redeem',code:'ABCDEF'}, {id:account,emailVerified:true,email:'pessoa@example.org'});
  const { query,params } = writes[0];
  assert.match(query,/to_jsonb\(c\)->>'recipient_account_id'\) IS NULL OR \(to_jsonb\(c\)->>'recipient_account_id'\)=\?/);
  assert.match(query,/c\.disabled_at IS NULL AND c\.expires_at>now\(\)/);
  assert.match(query,/c\.email IS NULL OR c\.email=\?/);
  assert.match(query,/count\(\*\) FROM ss_grants WHERE pass=c\.id\)<c\.max_uses/);
  assert.match(query,/c\.partner IS NULL OR .*count/s);
  assert.deepEqual(params.slice(2,4),[account,'pessoa@example.org']);
});
