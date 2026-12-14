import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { agencyDb, updateAgency, deleteAgency, changeAgencyMember, agencyMembers, currentAgency, activateAgency } from '../src/lib/agencies.ts';

test('agência exige identidade verificada',async()=>{
  for(const user of [null,{email:'test@example.org',emailVerified:false}]) {
    assert.equal(await currentAgency(user),null);
    assert.equal(await activateAgency('a'.repeat(64),user),false);
  }
});

test('convite Google de agência é pessoal e de uso único',{skip:process.env.RUN_AGENCY_TESTS!=='1'},async()=>{
  delete process.env.AGENCY_PUBLIC_ORIGIN;
  const sql=agencyDb();
  const token=randomBytes(32).toString('hex');
  const user={email:token.slice(0,20)+'@example.org',emailVerified:true};
  const [agency]=await sql`INSERT INTO ss_agencies(name,email,capacity,activation_hash,activation_expires)
    VALUES('Teste Google',${user.email},1,${createHash('sha256').update(token).digest('hex')},now()+interval '1 hour') RETURNING id`;
  try {
    assert.equal(await currentAgency(user),null);
    assert.equal(await activateAgency(token,{...user,email:'other@example.org'}),false);
    assert.equal(await activateAgency(token,user),true);
    assert.equal(await activateAgency(token,user),false);
    assert.equal((await currentAgency(user)).id,agency.id);
    const next={...user,email:'new-'+user.email};
    const form=new FormData();
    for (const [key,value] of Object.entries({name:'Teste Google',capacity:'1',days:'30',enabled:'on',previousEmail:user.email,email:next.email})) form.set(key,value);
    const origin='http://localhost:4321';
    const invite=await updateAgency(agency.id,form,origin,'test');
    assert.equal(await currentAgency(user),null);
    assert.equal(await currentAgency(next),null);
    await assert.rejects(updateAgency(agency.id,form,origin,'test'));
    const code=new URL(invite.link).hash.slice(1);
    assert.equal(await activateAgency(code,user),false);
    assert.equal(await activateAgency(code,next),true);
    form.set('previousEmail',next.email);
    assert.equal(await updateAgency(agency.id,form,origin,'test'),undefined);
    assert.equal((await currentAgency(next)).id,agency.id);
    await sql`UPDATE ss_agencies SET enabled=false WHERE id=${agency.id}`;
    assert.equal(await currentAgency(next),null);
    await changeAgencyMember(agency.id,user.email,'add','test');
    await assert.rejects(deleteAgency(agency.id,'other@example.org','test'));
    assert.equal((await agencyMembers(agency.id)).length,1);
    await deleteAgency(agency.id,next.email,'test');
    const audit=await sql`SELECT action FROM ss_audit WHERE target=${agency.id} AND actor='test' ORDER BY id`;
    assert.deepEqual(audit.map(row=>row.action),['Acesso da agência alterado','Agência atualizada','Associado incluído','Agência excluída']);
    assert.equal((await agencyMembers(agency.id)).length,0);
    assert.equal((await sql`SELECT id FROM ss_agencies WHERE id=${agency.id}`).length,0);
  } finally {
    await sql`DELETE FROM ss_audit WHERE target=${agency.id} AND actor='test'`;
    await sql`DELETE FROM ss_agency_members WHERE agency_id=${agency.id}`;
    await sql`DELETE FROM ss_agencies WHERE id=${agency.id}`;
  }
});
