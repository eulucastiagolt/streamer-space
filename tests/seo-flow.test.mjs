import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { buildSync,transformSync } from 'esbuild';
import { defaults,parseSettings } from '../src/lib/site-seo.ts';

test('salvar SEO exige administrador, mesma conta, origem e token',async()=>{
  const code=buildSync({entryPoints:['src/pages/api/account/seo.ts'],bundle:true,platform:'node',format:'cjs',write:false,
    external:['*/streamer-web-login','*/partnerships','*/device-sessions','*/site-seo']}).outputFiles[0].text;
  const module={};
  let admin=true,origin=true,writes=0;
  runInNewContext(code,{module,Response,TextDecoder,URLSearchParams,require:()=>({
    currentWebAccount:async()=>({id:'abc',emailVerified:true}),sameWebOrigin:()=>origin,isAdmin:async()=>admin,
    parseSettings,deviceDb:()=>async()=>{writes++;return [{}]}
  })});
  const submit=(csrf='valid',owner='abc')=>module.exports.POST({
    session:{get:()=> 'valid'},request:new Request('https://example.org/api/account/seo',{method:'POST',
      headers:{'X-Session-Form':'1','X-Form-Account':owner},body:new URLSearchParams({...defaults,csrf,revision:'0'})})
  });
  assert.equal((await (await submit()).json()).location,'/admin/seo/?salvo=1');
  assert.equal((await submit('expired')).status,419);
  assert.equal((await submit('valid','changed')).status,412);
  admin=false;
  assert.equal((await submit()).status,403);
  admin=true;origin=false;
  assert.equal((await submit()).status,403);
  assert.equal(writes,1);
});

test('consentimento antes da primeira tag e apenas uma integração por página',async()=>{
  const source=readFileSync('src/components/Metrics.astro','utf8').split('<script>')[1].split('</script>')[0];
  const {code}=transformSync(source,{loader:'ts'});
  for(const [mode,id] of [['ga','G-TEST1234'],['gtm','GTM-TEST1234']]) {
    const handlers={},scripts=[];
    const root={querySelector:key=>({addEventListener:(_,fn)=>handlers[key]=fn})};
    runInNewContext(code,{window:{},localStorage:{getItem:()=>null,setItem(){}},
      fetch:async()=>Response.json({mode,id}),document:{querySelector:()=>root,createElement:()=>({}),head:{append:s=>scripts.push(s.src)}}});
    await new Promise(resolve=>setImmediate(resolve));
    handlers['[data-decline]']();
    assert.deepEqual(scripts,[]);
    handlers['[data-accept]']();
    handlers['[data-accept]']();
    assert.deepEqual(scripts,['https://www.googletagmanager.com/'+(mode==='ga'?'gtag/js':'gtm.js')+'?id='+id]);
  }
});
