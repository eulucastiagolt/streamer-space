// node tests/google-local.mjs (add --live to spend a small part of the test allocation)
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { dev } from 'astro';
import { neon } from '@neondatabase/serverless';
import { issueDesktopToken, signingKey } from '../src/lib/desktop-jwt.ts';

const server = await dev({server:{host:'127.0.0.1',port:4391},logLevel:'error'});
const origin='http://127.0.0.1:'+server.address.port;
const api=origin+'/api/v1/integrations/';
try {
  const config=async()=> (await fetch(api+'multichat/config')).json();
  const initial=await config();
  console.log('Local', {youtube:initial.youtube,googleTtsFree:initial.googleTtsFree});
  assert.equal((await fetch(origin+'/admin/apis/')).status,403);
  const speak=(token,voice)=>fetch(api+'tts/free',{method:'POST',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify({text:'Teste de voz.',voice:'pt-BR-Standard-'+voice,languageCode:'pt-BR',rate:1})});
  assert.equal((await speak('invalid','A')).status,401);
  const sql=neon(process.env.STREAMER_ACCOUNTS_DATABASE_URL);
  assert.equal((await sql.query("select current_setting('neon.branch_id') as id"))[0].id,'br-misty-water-b64fycsc');
  const id=randomBytes(32).toString('hex'),sid=randomUUID();
  const token=await issueDesktopToken(id,signingKey(),sid);
  await sql.transaction([
    sql`INSERT INTO streamer_accounts(id,display_name) VALUES(${id},'Teste local TTS')`,
    sql`INSERT INTO ss_device_sessions(id,account_id,refresh_hash,expires_at)
      VALUES(${sid},${id},${randomBytes(32).toString('hex')},now()+interval '90 seconds')`
  ]);
  try {
    assert.equal((await speak(token,'invalid')).status,400);
    if(process.argv.includes('--live')) {
      for(const voice of ['A','B']) {
        const response=await speak(token,voice);
        console.log(voice,response.status);
        assert.equal(response.status,200);
        assert.equal(response.headers.get('content-type'),'audio/mpeg');
        assert.ok((await response.arrayBuffer()).byteLength>1000);
      }
      const final=await config();
      assert.equal(final.googleTtsFree,true);
      assert.equal(final.youtube,true);
    }
  } finally {
    await sql`DELETE FROM streamer_accounts WHERE id=${id} AND display_name='Teste local TTS'`;
  }
} finally {
  await server.stop();
}
