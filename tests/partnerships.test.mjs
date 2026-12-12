import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {neon} from '@neondatabase/serverless';
import {change, benefit, overview, isAdmin} from '../src/lib/partnerships.ts';

const form = values => {
  const data = new FormData();
  for (const [key,value] of Object.entries(values)) data.set(key,value);
  return data;
};
const user = () => ({id:randomBytes(32).toString('hex'),email:'example@example.org',emailVerified:true});
test('apenas o ID configurado administra as parcerias',async()=>{
  const outsider = user();
  assert.equal(isAdmin(outsider),false);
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
  process.env.STREAMER_ADMIN_ACCOUNT_ID=admin.id;
  process.env.STREAMER_AUTH_ISSUER='https://auth.example.test';
  process.env.STREAMER_BENEFITS_DATABASE_URL='postgres://test:test@db.example.test/test';
  const grant={action:'grant',partner:'11111111-1111-1111-1111-111111111111',account:user().id,days:30,confirm:'yes'};
  for(const invalid of [{confirm:''},{days:''},{days:7},{account:''},{partner:''}])
    await assert.rejects(change(admin,form({...grant,...invalid})),/Dados inválidos/);
});
test('concorrência, cotas, revogação e convites em base de teste',{skip:process.env.RUN_PARTNER_TESTS!=='1'},async()=>{
  const sql=neon(process.env.STREAMER_BENEFITS_DATABASE_URL);
  const admin=user(),a=user(),b=user(),c=user();
  process.env.STREAMER_ADMIN_ACCOUNT_ID=admin.id;
  const run=(action,values)=>change(admin,form({action,...values}));
  const redeem=(account,code)=>change(account,form({action:'redeem',code}));
  const code='SS-'+randomBytes(10).toString('hex');
  const {id:partner}=await run('partner',{name:code,kind:'Streamer',capacity:1});
  try {
    const common={partner,days:30,validity:30};
    const {id:reward}=await run('benefit',{name:code,days:90});
    await assert.rejects(run('coupon',{...common,code,uses:1}),/Dados inválidos/);
    const coupon=await run('coupon',{benefit:reward,code,uses:1,validity:30,days:0});
    const listing=await overview(admin);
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
    const {secret}=await run('invite',{...common,days:0,email:c.email});
    await assert.rejects(redeem({...c,emailVerified:false},secret));
    await assert.rejects(redeem({...c,email:'different@example.org'},secret));
    const lifetime=await redeem(c,secret);
    assert.equal((await benefit(c.id)).until,null);
    await run('revoke',{id:lifetime.id,confirm:'yes'});
    await assert.rejects(redeem(a,secret));
  } finally {
    await sql.transaction([
      sql`DELETE FROM ss_audit WHERE actor IN (${admin.id},${a.id},${b.id},${c.id})`,
      sql`UPDATE ss_partners SET coupon=NULL WHERE id=${partner}`,
      sql`DELETE FROM ss_grants WHERE pass IN (SELECT id FROM ss_passes WHERE partner=${partner} OR label=${code.toUpperCase()})`,
      sql`DELETE FROM ss_passes WHERE partner=${partner} OR label=${code.toUpperCase()}`,
      sql`DELETE FROM ss_partners WHERE id=${partner}`,
      sql`DELETE FROM ss_benefits WHERE name=${code}`
    ]);
  }
});
