import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,parseSettings,robotsDefault} from '../src/lib/site-seo.ts';

const parse = values => parseSettings(new URLSearchParams({...defaults,...values}));
test('métricas desligadas por padrão, ID obrigatório e apenas um modo ativo',()=>{
  assert.equal(parse({}).mode,'off');
  assert.equal(parse({mode:'gtm',gtm:'gtm-abc123',ga:'G-TEST1234'}).gtm,'GTM-ABC123');
  for(const values of [{mode:'gtm'},{mode:'ga'},{mode:'all'},{ga:'<script>'},{bing:'" onload="x'},{google:'<meta>'}])
    assert.equal(typeof parse(values),'string');
});
test('arquivos de texto, restauração das regras e validação de vendedores',()=>{
  const ads = 'OWNERDOMAIN=example.org\n# comment\ngoogle.com, pub-1234, DIRECT, f08c47fec0942fa0';
  assert.equal(parse({ads}).ads,ads);
  assert.equal(parse({robots:''}).robots,robotsDefault);
  for(const values of [{ads:'<script>'},{ads:'invalid'},{robots:'Disallow: /'},{robots:'User-agent: *\n<html>'}])
    assert.equal(typeof parse(values),'string');
});
