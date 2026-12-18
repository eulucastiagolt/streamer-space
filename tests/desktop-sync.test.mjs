import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { deviceDb, revokeDeviceSession } from '../src/lib/device-sessions.ts';
import { issueDesktopToken } from '../src/lib/desktop-jwt.ts';
import { changeLive, readLive } from '../src/lib/tiktok-live.ts';

test('TikTok e sessões em duas contas temporárias no Neon dev', { skip: process.env.TEST_PROFILE !== 'yes' }, async t => {
  const sql = deviceDb();
  assert.equal((await sql.query("select current_setting('neon.branch_id') id"))[0].id, 'br-misty-water-b64fycsc');
  const hash = () => randomBytes(32).toString('hex');
  const a = hash(), b = hash();
  await sql`insert into streamer_accounts(id) values(${a}),(${b})`;
  t.after(async () => {
    await sql`delete from ss_tiktok_live where account_id in (${a},${b})`;
    await sql`delete from streamer_accounts where id in (${a},${b})`;
  });
  const key = randomBytes(32);
  process.env.STREAMER_DEVICE_JWT_SECRET = key.toString('hex');
  delete process.env.STRIPE_LIVE_SECRET_KEY;
  delete process.env.STREAMER_BENEFITS_DATABASE_URL;
  const { createHandler } = await import('../.netlify/build/entry.mjs');
  const handler = createHandler({});
  async function device(id,name,expired=false) {
    const sid = randomUUID();
    await sql`insert into ss_device_sessions(id,account_id,device_name,refresh_hash,expires_at)
      values(${sid},${id},${name},${hash()},now()+make_interval(days=>${expired?-1:1}))`;
    return {sid, token: await issueDesktopToken(id,key,sid)};
  }
  const call = async (session, path, status, body) => {
    const res = await handler(new Request('https://streamerspace.com.br/api/v1/account/'+path, {
      headers: {Authorization:'Bearer '+session.token,'Content-Type':'application/json'},
      method: body ? 'PUT' : 'GET', body: JSON.stringify(body)
    }), { ip:'192.0.2.3' });
    assert.equal(res.status,status,path);
    assert.equal(res.headers.get('cache-control'),'private, no-store');
    return res.json();
  };
  const first = await device(a,'PC'), other = await device(b,'Outro');
  const expired = await device(a,'Velho',true);
  assert.deepEqual(await call(expired,'devices',401),{error:{code:'authentication_required'}});
  assert.deepEqual(await call(first,'devices?id='+b,200),{devices:[{name:'PC',current:true}]});
  const empty = {username:null,revision:0,nextChangeAt:null};
  assert.deepEqual((await call(first,'me',200)).account.tiktokLive,empty);
  await call(first,'tiktok-live',422,{username:'@@bad',revision:0});
  const initial = await call(first,'tiktok-live',200,{username:' @Canal ',revision:0,accountId:b});
  assert.deepEqual(initial,{username:'canal',revision:1,nextChangeAt:null});
  assert.deepEqual(await call(first,'tiktok-live',200,{username:'CANAL',revision:0}),initial);
  assert.deepEqual(await call(first,'tiktok-live',409,{username:'outro',revision:0}),initial);
  const second = await device(a,'Notebook');
  assert.deepEqual((await call(second,'me',200)).account.tiktokLive,initial);
  assert.deepEqual(await call(first,'devices',200),{devices:[{name:'Notebook',current:false},{name:'PC',current:true}]});
  const now = Math.floor(Date.now()/1000);
  const race = await Promise.all(['site','desktop'].map(name=>changeLive(a,name,1,'free',now)));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert.deepEqual(race[0].body,race[1].body);
  const end = now+2592000;
  assert.equal(race[0].body.nextChangeAt,end);
  assert.deepEqual(await call(second,'tiktok-live',429,{username:'novo',revision:2,plan:'pro'}),race[0].body);
  assert.equal((await changeLive(a,'premium',2,'pro',now)).body.nextChangeAt,end);
  assert.equal((await changeLive(a,'novo',3,'free',end-1)).status,429);
  assert.equal((await changeLive(a,'novo',3,'free',end)).status,200);
  assert.deepEqual(await readLive(b),empty);
  assert.deepEqual(await call(other,'devices',200),{devices:[{name:'Outro',current:true}]});
  await revokeDeviceSession(a,first.sid);
  await call(first,'devices',401);
  await call(first,'tiktok-live',401,{username:'novo',revision:4});
  t.mock.method(globalThis,'fetch',async()=>{throw Error('offline')});
  await call(second,'devices',503);
  t.mock.restoreAll();
});
