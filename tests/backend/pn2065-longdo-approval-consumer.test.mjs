import test from "node:test";
import assert from "node:assert/strict";
import { createPn2065ApprovalConsumer } from "../../supabase/functions/_shared/pn2065-longdo-approval-consumer.mjs";
const input={ownerUid:"synthetic-owner",operationId:"c51a8455-d583-4c82-8bc8-6c2c479035dc",direction:"REVERSE",
  routeId:"D-aa337c1d-536d-47ba-867a-292151263d2e",geometryRevision:3,from:[101.451627,6.781709],to:[101.489036,6.852032]};
test("pass the server-proven route revision and ordered exact pin pair to the single pilot RPC",async()=>{
  const consume=createPn2065ApprovalConsumer(async (name,args)=>{
    assert.equal(name,"hdms_consume_pn2065_longdo_preview");
    assert.deepEqual(args,{p_owner:input.ownerUid,p_operation:input.operationId,p_direction:"REVERSE",
      p_route:input.routeId,p_revision:3,p_from_lon:101.451627,p_from_lat:6.781709,p_to_lon:101.489036,p_to_lat:6.852032});
    return {data:true,error:null};
  });
  assert.equal(await consume(input),true);
});
test("false, missing RPC and malformed scopes never authorize a provider call",async()=>{
  for(const response of [{data:false},{data:"true"},{data:true,error:{code:"unavailable"}}]) {
    assert.equal(await createPn2065ApprovalConsumer(async()=>response)(input),false);
  }
  assert.equal(await createPn2065ApprovalConsumer(async()=>{throw Error("unavailable");})(input),false);
  let called=0;
  assert.equal(await createPn2065ApprovalConsumer(async()=>{called++;return {data:true};})({...input,from:[0]}),false);
  assert.equal(called,0);
});
