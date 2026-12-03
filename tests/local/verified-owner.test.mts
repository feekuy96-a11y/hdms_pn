import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeOwnerGuard } from '../../supabase/functions/_shared/verified-owner.mts';
const ownerUid = '00000000-0000-4000-8000-000000000001';
const otherUid = '00000000-0000-4000-8000-000000000002';
const cfg = {enabled:'1', ownerUid};
const good = 'Bearer synthetic.owner.accepted';
const headers = (authorization?: string) => new Headers(authorization ? {authorization} : {});
const permit = {data:{user:{id:ownerUid,is_anonymous:false}},error:null};
const no = {ok:false};
test('owner gets same authoritative UID on two devices without machine hints', async () => {
  const guard = makeOwnerGuard(cfg, async () => permit);
  for (const suffix of ['accepted','otherdevice']) assert.deepEqual(await guard(headers('Bearer synthetic.owner.'+suffix)),{ok:true,ownerUid});
});
test('disabled and malformed config skip verifier', async () => {
  for (const configuration of [{}, {...cfg,enabled:'0'},{...cfg,enabled:'true'},{...cfg,ownerUid:'all'}]) {
    let called = 0;
    assert.deepEqual(await makeOwnerGuard(configuration, async () => {called++; return permit;})(headers(good)), no);
    assert.equal(called,0);
  }
});
test('no token, malformed tokens, and duplicate headers skip verifier', async () => {
  let called = 0;
  const guard = makeOwnerGuard(cfg, async () => {called++; return permit;});
  for (const raw of [undefined,'Basic a.b.c','Bearer a.b','Bearer a.b.c, Bearer d.e.f','Bearer a.b.'+'x'.repeat(8192)]) assert.deepEqual(await guard(headers(raw)),no);
  assert.equal(called,0);
});
test('other user is not owner despite claims', async () => {
  const request = new Headers({authorization:good,'x-hdms-owner-uid':ownerUid,'x-hdms-staff-code':'fake'});
  assert.deepEqual(await makeOwnerGuard(cfg, async () => ({...permit,data:{user:{id:otherUid,is_anonymous:false,user_metadata:{id:ownerUid,role:'owner'}}}}))(request),no);
});
test('unverified, anonymous and missing anonymity fail closed', async () => {
  for (const result of [{data:null,error:new Error('fake signature')},{...permit,error:new Error('failed')},{data:{user:null},error:null},{data:{user:{id:ownerUid,is_anonymous:true}},error:null},{data:{user:{id:ownerUid}},error:null}]) {
    assert.deepEqual(await makeOwnerGuard(cfg, async () => result)(headers('Bearer synthetic.owner.forged')),no);
  }
});
test('verifier outage denies and no localhost or machine fallbacks', async () => {
  const guard = makeOwnerGuard(cfg, async () => {throw new Error('provider unavailable');});
  assert.deepEqual(await guard(new Headers({authorization:good,'origin':'http://localhost:3000','x-hdms-staff-code':'fake'})),no);
});
