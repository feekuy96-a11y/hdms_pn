import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readReferenceEligibilityWitness, READ_REFERENCE_WITNESS_SQL } from "./read-witness-reference.mjs";

test("reference uses caller tx and exact scope and hashes PostgreSQL bigint bytes without rounding",async()=>{
  const exact='["retained", 9223372036854775800]';
  const tx={async query(query,args){
    assert.equal(query,READ_REFERENCE_WITNESS_SQL);
    assert.deepEqual(args,["M","REVERSE"]);
    return {rows:[{witness:exact}]};
  }};
  assert.equal(await readReferenceEligibilityWitness({tx,key:{routeId:"M",direction:"REVERSE"}}),
    createHash("sha256").update(exact).digest("hex"));
});

test("invalid scope, absent, duplicate and oversized witness fail closed",async()=>{
  const key={routeId:"M",direction:"FORWARD"};
  for(const rows of [[],[{witness:null}],[{witness:"1"},{witness:"2"}],[{witness:"".padEnd(65537,"X")}]]){
    assert.equal(await readReferenceEligibilityWitness({tx:{query:async()=>({rows})},key}),null);
  }
  assert.equal(await readReferenceEligibilityWitness({tx:{query:async()=>assert.fail("unsafe scope must not query")},
    key:{routeId:"M",direction:"UNKNOWN"}}),null);
});
