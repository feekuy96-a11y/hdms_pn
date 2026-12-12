import test from "node:test";
import assert from "node:assert/strict";
import {pn2065OwnerRedirect as dest,pn2065OwnerStart as hash,resolvePn2065OwnerLink as resolve,requestPn2065OwnerLink as send} from "../../lib/pn2065-owner-link.mjs";
const t={enabled:true,pendingAt:"100",now:200};
test("the exact admin page activates explicitly and returns only a started, recent PKCE flow",()=>{
  assert.equal(resolve({...t,href:dest+hash}),"start");
  assert.equal(resolve({...t,href:dest+"?code=fixture"}),"finish");
  for(const x of [{enabled:false},{pendingAt:null},{now:3600200},{pendingAt:"300"},{href:dest+"?code=fixture&next=https://other.invalid"}])
    assert.equal(resolve({...t,href:dest+"?code=fixture",...x}),"off");
  assert.equal(resolve({...t,href:"https://other.invalid/hdms_pn/admin/"+hash}),"off");
});
test("email request stays existing-account only and uses the exact verified redirect",async()=>{
  let calls=0;
  const signInWithOtp=async input=>{calls++;assert.deepEqual(input,{email:"owner@example.invalid",
    options:{shouldCreateUser:false,emailRedirectTo:dest}});return {error:null};};
  assert.equal(await send({signInWithOtp,email:"invalid"}),false);
  assert.equal(await send({signInWithOtp,email:" owner@example.invalid "}),true);
  assert.equal(calls,1);
});
