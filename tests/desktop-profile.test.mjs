import {googlePhoto} from '../src/lib/google-photo.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {accountId,webAccountIssuer} from '../src/lib/streamer-account.ts';
import {issueDesktopToken} from '../src/lib/desktop-jwt.ts';
import {deviceDb} from '../src/lib/device-sessions.ts';
import {deviceResponse} from './device-fixture.mjs';

test('foto do perfil aceita apenas URLs HTTPS do Google', () => {
  const photo = 'https://lh3.googleusercontent.com/a/test=s96-c';
  assert.equal(googlePhoto(photo), photo);
  for (const invalid of [null, '', 'invalid', 'http://lh3.googleusercontent.com/a',
    'https://lh3.googleusercontent.com.example.org/a', 'https://user@lh3.googleusercontent.com/a']) {
    assert.equal(googlePhoto(invalid), undefined);
  }
});

test('perfil no build Netlify com dois usuários do Neon dev e sessões simuladas', {
  skip: process.env.TEST_PROFILE !== 'yes'
},async t=>{
  const sql=deviceDb();
  assert.equal((await sql.query("select current_setting('neon.branch_id') as id"))[0].id,'br-misty-water-b64fycsc');
  const users=await sql.query('select id,email,image,"createdAt" from neon_auth."user" order by image nulls last limit 2');
  assert.equal(users.length,2);
  const {createHandler}=await import('../.netlify/build/entry.mjs');
  const handler=createHandler({});
  const key=randomBytes(32);
  process.env.STREAMER_DEVICE_JWT_SECRET=key.toString('hex');
  delete process.env.STRIPE_LIVE_SECRET_KEY;
  delete process.env.STREAMER_BENEFITS_DATABASE_URL;
  const sid=randomUUID();
  const realFetch=globalThis.fetch;
  let id, fail=false;
  t.mock.method(globalThis,'fetch',async (input,options)=>{
    const {query}=JSON.parse(options.body);
    if(query.includes('FROM ss_device_sessions')) return deviceResponse(options,id,sid);
    if(query.includes('ss_desktop_profile')) {
      if(fail) throw Error('offline');
      return realFetch(input,options);
    }
    return Response.json({fields:[],rows:[]});
  });
  const me=token=>handler(new Request('https://streamerspace.com.br/api/v1/account/me?id=ignored',{
    headers:{Authorization:'Bearer '+token}
  }),{ip:'192.0.2.1'});
  assert.equal((await me('invalid')).status,401);
  for(const user of [...users,null,users[0]]) {
    id=user?accountId(webAccountIssuer(),user.id):randomBytes(32).toString('hex');
    const res=await me(await issueDesktopToken(id,key,sid));
    assert.equal(res.status,200);
    assert.equal(res.headers.get('cache-control'),'private, no-store');
    const {account}=await res.json();
    assert.equal(account.id,id);
    assert.equal(account.plan,'free');
    if(user && !fail) {
      assert.ok(account.photo === (user.image === null ? null : googlePhoto(user.image)));
      assert.ok(account.email && account.email===user.email);
      assert.ok(account.createdAt===new Date(user.createdAt).toISOString());
    } else {
      assert.equal(Object.hasOwn(account,'photo'),false);
      assert.equal(account.email,null);
      assert.equal(account.createdAt,null);
    }
    if(!user) fail=true;
  }
});
