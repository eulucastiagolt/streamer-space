import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { neon } from '@neondatabase/serverless';
import { issueDesktopToken, signingKey } from '../src/lib/desktop-jwt.ts';
import { synthesize, ttsAvailable } from '../src/lib/google-tts.ts';
import { deviceResponse } from './device-fixture.mjs';

const url = 'https://streamerspace.com.br/api/v1/integrations/tts/free';
test('TTS requires Bearer', async () => {
  for (const authorization of ['', 'Bearer invalid']) {
    assert.equal((await synthesize(new Request(url, { headers: { authorization } }))).status, 401);
  }
});
test('Standard voices and shared quota on development Neon', {skip:process.env.TEST_TTS !== 'yes'}, async t => {
  const env = { STREAMER_ACCOUNTS_DATABASE_URL:process.env.STREAMER_ACCOUNTS_DATABASE_URL,
    STREAMER_DEVICE_JWT_SECRET:'a'.repeat(64), STREAMER_SPACE_OFFICIAL_YOUTUBE_API_KEY:'mock' };
  const sql = neon(env.STREAMER_ACCOUNTS_DATABASE_URL);
  const [branch] = await sql.query("select current_setting('neon.branch_id') as id");
  assert.equal(branch.id, 'br-misty-water-b64fycsc');
  const table = 'tts_test_' + randomUUID().replaceAll('-', '');
  const migration = await readFile('db/migrations/014-google-tts.sql','utf8');
  await sql.query(migration.replaceAll('ss_tts_monthly',table));
  t.after(async () => { await sql.query('DROP TABLE ' + table); });
  const account = 'f'.repeat(64), sid = randomUUID();
  const token = await issueDesktopToken(account, signingKey(env), sid);
  let calls = 0;
  let blocked = true;
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis,'fetch',async (input, options) => {
    const path = new URL(input).pathname;
    if (path === '/sql') {
      if (options.body.includes('ss_device_sessions')) return deviceResponse(options,account,sid);
      return realFetch(input,{...options,body:options.body.replaceAll('ss_tts_monthly',table)});
    }
    assert.equal(options.headers['X-Goog-Api-Key'],'mock');
    if (blocked) return Response.json({error:{message:'secret',details:[{reason:'API_KEY_SERVICE_BLOCKED'}]}},{status:403});
    if (path === '/v1/voices') return Response.json({voices:['pt-BR','cmn-CN','cmn-TW','fil-PH','yue-HK']
      .flatMap(code=>['A','B'].map(v=>({name:code+'-Standard-'+v})))});
    assert.equal(path,'/v1/text:synthesize');
    assert.equal(JSON.parse(options.body).audioConfig.audioEncoding,'MP3');
    calls++;
    return Response.json({audioContent:'SUQz'});
  });
  const speak = (suffix='A',text='Oi',languageCode='pt-BR',prefix=languageCode) => synthesize(new Request(url,{method:'POST',
    headers:{authorization:'Bearer '+token},body:JSON.stringify({text,voice:prefix+'-'+suffix,languageCode,rate:1})}),env);
  for (const code of ['c-CN','cmnn-CN','cmn-cn','cmn']) assert.equal((await speak('Standard-A','Oi',code)).status,400);
  assert.equal((await speak('Standard-A','Oi','cmn-CN','cmn-TW')).status,400);
  assert.equal((await speak('Neural2-A','Oi','fil-PH')).status,400);
  assert.equal((await speak('WaveNet-A')).status,400);
  assert.equal((await speak('Standard-A')).status,429);
  await sql.query("INSERT INTO "+table+"(month_start,external_ceiling,verified_until) VALUES(date_trunc('month',now() AT TIME ZONE 'America/Los_Angeles'),3799984,now()+interval '1 hour')");
  assert.equal(await ttsAvailable(env),false);
  const denied = await speak('Standard-A');
  assert.equal(denied.status,502);
  assert.deepEqual(await denied.json(),{error:'API_KEY_SERVICE_BLOCKED'});
  blocked = false;
  assert.equal((await speak('Standard-Z','Oi','yue-HK')).status,400);
  for(const code of ['cmn-CN','cmn-TW','fil-PH','yue-HK']) {
    assert.equal((await speak('Standard-A','Oi',code)).status,200);
  }
  for(const voice of ['Standard-A','Standard-B']) {
    const r=await speak(voice);
    assert.equal(r.status,200);
    assert.equal(r.headers.get('content-type'),'audio/mpeg');
    assert.equal(await r.text(),'ID3');
  }
  assert.equal(await ttsAvailable(env),true);
  const results=await Promise.all(Array.from({length:8},()=>speak('Standard-A')));
  assert.equal(results.filter(r=>r.status===200).length,2);
  assert.equal(results.filter(r=>r.status===429).length,6);
  assert.equal(await ttsAvailable(env),false);
  assert.equal((await speak('Standard-B')).status,429);
  assert.equal(calls,8);
});
