import {recentLogin} from '../src/lib/recent-login.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {neon, NeonDbError} from '@neondatabase/serverless';
import {partnerFailure, change, benefit, overview, isAdmin} from '../src/lib/partnerships.ts';

test('alterações administrativas exigem login recente',()=>{
  const now=Date.now();
  assert.equal(recentLogin({},now),false);
  assert.equal(recentLogin({authenticatedAt:now-900000},now),false);
  assert.equal(recentLogin({authenticatedAt:now+1},now),false);
  assert.equal(recentLogin({authenticatedAt:now-899999},now),true);
});

const form = values => {
  const data = new FormData();
  for (const [key,value] of Object.entries(values)) data.set(key,value);
  return data;
};
const user = () => ({id:randomBytes(32).toString('hex'),email:'example@example.org',emailVerified:true});
test('apenas um administrador cadastrado administra as parcerias',async()=>{
  const outsider = user();
  process.env.STREAMER_ADMIN_ACCOUNT_ID=outsider.id;
  assert.equal(await isAdmin(outsider),false);
  await assert.rejects(change(outsider,form({action:'partner'})),/Acesso negado/);
  await assert.rejects(change(outsider,form({action:'grant',confirm:'yes'})),/Acesso negado/);
  await assert.rejects(overview(outsider),/Acesso negado/);
});
test('concessão direta exige confirmação, conta e duração explícitas',async t=>{
  const admin=user();
  const previous={...process.env};
  t.after(()=>{
    for(const key of ['STREAMER_ADMIN_ACCOUNT_ID','STREAMER_AUTH_ISSUER','STREAMER_BENEFITS_DATABASE_URL']){
      if(previous[key]===undefined) delete process.env[key];
      else process.env[key]=previous[key];
    }
  });
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    const {query,params}=JSON.parse(init.body);
    assert.match(query,/FROM public.ss_admins/);
    assert.deepEqual(params,[admin.id]);
    return Response.json({fields:[{name:'ok',dataTypeID:23}],rows:[['1']]});
  });
  process.env.STREAMER_AUTH_ISSUER='https://auth.example.test';
  process.env.STREAMER_BENEFITS_DATABASE_URL='postgres://test:test@db.example.test/test';
  const grant={action:'grant',partner:'11111111-1111-1111-1111-111111111111',account:user().id,days:30,confirm:'yes'};
  for(const invalid of [{confirm:''},{days:''},{days:7},{account:''},{partner:''}])
    await assert.rejects(change(admin,form({...grant,...invalid})),/Dados inválidos/);
});
test('concorrência, cotas, revogação e convites em base de teste',{skip:process.env.RUN_PARTNER_TESTS!=='1'},async()=>{
  const sql=neon(process.env.STREAMER_BENEFITS_DATABASE_URL);
  const admin=user(),a=user(),b=user(),c=user();
  await sql`INSERT INTO ss_admins(account_id) VALUES (${admin.id})`;
  const run=(action,values)=>change(admin,form({action,...values}));
  const redeem=(account,code)=>change(account,form({action:'redeem',code}));
  const code='SS-'+randomBytes(10).toString('hex');
  let partner;
  try {
    partner=(await run('partner',{name:code,kind:'Streamer',capacity:1})).id;
    const common={partner,days:30,validity:30};
    const {id:reward}=await run('benefit',{name:code,days:90});
    await assert.rejects(run('coupon',{...common,code,uses:1}),/Dados inválidos/);
    const coupon=await run('coupon',{benefit:reward,code,uses:1,validity:30,days:0});
    const remove={id:coupon.id,confirm:'yes'};
    await assert.rejects(run('deleteCoupon',remove));
    await run('editCoupon',{id:coupon.id,benefit:reward,code,uses:1,notes:'Teste'});
    const listing=await overview(admin);
    assert.equal(listing.passes.find(p=>p.id===coupon.id).notes,'Teste');
    assert.equal(listing.passes.find(p=>p.id===coupon.id).days,90);
    await run('editPartner',{id:partner,name:code,kind:'Streamer',capacity:1,benefit:reward,coupon:coupon.id});
    const linked=(await overview(admin)).partners.find(p=>p.id===partner);
    assert.equal(linked.benefit,reward);
    assert.equal(linked.coupon,coupon.id);
    assert.equal(linked.used,0);
    const results=await Promise.allSettled([redeem(a,code),redeem(b,code)]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    const first=results[0].status==='fulfilled'?a:b;
    const grant=(await overview(admin)).grants.find(g=>g.account_id===first.id);
    assert.ok((await benefit(first.id)).until);
    assert.equal((await benefit(first.id)).name,code);
    assert.equal((await overview(admin)).partners.find(p=>p.id===partner).used,0);
    await run('revoke',{id:grant.id,confirm:'yes'});
    assert.equal(await benefit(first.id),null);
    await assert.rejects(redeem(first,code));
    await run('disable',{id:coupon.id,confirm:'yes'});
    await assert.rejects(redeem(c,code));
    await assert.rejects(run('deleteCoupon',remove));
    await run('archiveCoupon',remove);
    const archived=await overview(admin);
    assert.ok(!archived.passes.some(p=>p.id===coupon.id));
    assert.ok(archived.grants.some(g=>g.id===grant.id));
    assert.equal(archived.partners.find(p=>p.id===partner).coupon,null);
    const spare=await run('coupon',{benefit:reward,code:code+'2',uses:1,validity:30});
    const unused={id:spare.id,confirm:'yes'};
    await run('disable',unused);
    await assert.rejects(run('archiveCoupon',unused));
    await run('deleteCoupon',unused);
    assert.equal((await sql`SELECT id FROM ss_passes WHERE id=${spare.id}`).length,0);
    const {secret}=await run('invite',{...common,days:0,email:c.email});
    await assert.rejects(redeem({...c,emailVerified:false},secret));
    await assert.rejects(redeem({...c,email:'different@example.org'},secret));
    const lifetime=await redeem(c,secret);
    assert.equal((await benefit(c.id)).until,null);
    await run('revoke',{id:lifetime.id,confirm:'yes'});
    await assert.rejects(redeem(a,secret));
  } finally {
    await sql.transaction([
      sql`DELETE FROM ss_admins WHERE account_id=${admin.id}`,
      sql`DELETE FROM ss_audit WHERE actor IN (${admin.id},${a.id},${b.id},${c.id})`,
      sql`UPDATE ss_partners SET coupon=NULL WHERE id=${partner}`,
      sql`DELETE FROM ss_grants WHERE pass IN (SELECT id FROM ss_passes WHERE partner=${partner} OR label IN (${code.toUpperCase()},${code.toUpperCase()+'2'}))`,
      sql`DELETE FROM ss_passes WHERE partner=${partner} OR label IN (${code.toUpperCase()},${code.toUpperCase()+'2'})`,
      sql`DELETE FROM ss_partners WHERE id=${partner}`,
      sql`DELETE FROM ss_benefits WHERE name=${code}`
    ]);
  }
});

test('falhas de parceiros classificam conflitos, validação e falhas internas sem divulgar dados',()=>{
  const error = Object.assign(new NeonDbError('dados internos'), {code:'23505', constraint:'ss_partners_account_id_key'});
  assert.deepEqual(partnerFailure(error), {status:409,reason:'account_linked'});
  assert.equal(partnerFailure(Error('Conta inválida')).status,422);
  assert.equal(partnerFailure(Error('Dados inválidos')).status,422);
  assert.equal(partnerFailure(Error('Indisponível')).status,409);
  error.code='42501';
  assert.deepEqual(partnerFailure(error), {status:500,reason:'database',code:'42501'});
  assert.deepEqual(partnerFailure(Error('dados internos')), {status:500,reason:'unexpected'});
});
