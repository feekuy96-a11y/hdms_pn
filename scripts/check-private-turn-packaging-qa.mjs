import assert from "node:assert/strict";
const local="http://127.0.0.1:54321";
const fn=local+"/functions/v1/hdms-split-detour-drafts";
const mode=process.env.QA_TURN_MODE;
const anon=process.env.QA_LOCAL_ANON_KEY;
const key=process.env.QA_MACHINE_CODE;
const named=async(body,code=key,origin)=>{
  const headers={apikey:anon,"content-type":"application/json"};
  if(code)headers["x-hdms-staff-code"]=code;
  if(origin)headers.origin=origin;
  const r=await fetch(fn,{method:"POST",headers,body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  const v=await r.json().catch(()=>({}));
  return {status:r.status,body:v};
};
const ok=async(body,expected=200)=>{
  const r=await named(body);
  const safeCode=typeof r.body.error==="string" && /^[a-z_]{1,50}$/.test(r.body.error)?r.body.error:"none";
  assert.equal(r.status,expected,body.action+" HTTP "+r.status+" code "+safeCode);
  return r.body;
};
assert.equal((await named({action:"listDrafts"},"")).status,401,"exact Edge must boot and reject missing code");
assert.equal((await named({action:"listDrafts"},key,"https://foreign.invalid")).status,401,"browser origin must be rejected");
assert.deepEqual(await ok({action:"listDrafts"}),{items:[]});
const placeholder="D2-00000000-0000-4000-8000-000000000001";
const denied=await fetch(local+"/rest/v1/rpc/doh_staff_split_confirmed_turn_write",{
  method:"POST",headers:{apikey:anon,Authorization:"Bearer "+anon,"content-type":"application/json"},
  body:JSON.stringify({p_id:placeholder,p_direction:"ab",p_expected:1,p_turn_revision:1,p_operation:crypto.randomUUID(),
    p_fingerprint:"a".repeat(64),p_state:{status:"CLEARED"}}),
});
assert.ok(denied.status>=400&&denied.status<500,"guest direct RPC status "+denied.status);
if(mode==="dormant"){
  await ok({action:"readTurnDraft",detourId:placeholder,direction:"ab"},400);
  console.log("Actual local Edge packaged with default gates off; ordinary read works and private turn/guest access denied.");
} else {
  const create=await ok({action:"createDraft",operationId:crypto.randomUUID(),shared:{name:"ร่างสมมุติ",mode:"TWO_WAY"}});
  const id=create.detourId;
  const ab=[[101,6],[101.02,6]], ba=[[101.02,6.001],[101,6.001]];
  const guide="เลี้ยวซ้าย\nเลี้ยวขวา\nกลับรถ";
  const save=async(direction,line,guidance,expectedRevision)=>ok({action:"saveDraftDirection",detourId:id,direction,expectedRevision,
    operationId:crypto.randomUUID(),details:{roadSide:direction==="ab"?"left":"right",start:{coord:line[0]},end:{coord:line[1]},line,guidance}});
  const view=async direction=>ok({action:"readTurnDraft",detourId:id,direction});
  let result=await save("ab",ab,guide,create.revision);
  result=await save("ba",ba,guide,result.revision);
  const bind=async (read,index,coordinate,expected=200)=>ok({action:"confirmTurnDraft",detourId:id,direction:read.direction,expectedRevision:read.revision,
    operationId:crypto.randomUUID(),contextFingerprint:read.contextFingerprint,stepId:read.steps[index].id,coordinate,confirmation:"VERIFIED"},expected);
  await bind(await view("ab"),0,[101.005,6]);
  await bind(await view("ab"),2,[101.015,6]);
  await bind(await view("ba"),0,[101.015,6.001]);
  const before=await view("ab");
  const reverse=await view("ba");
  await bind(before,1,[101.01,6.01],422);
  const after=await bind(before,1,[101.01,6]);
  assert.deepEqual(after.turns.map(t=>t.number),[1,2,3]);
  assert.deepEqual([after.turns[0],after.turns[2]],before.turns);
  assert.deepEqual((await view("ba")).turns,reverse.turns);
  assert.deepEqual((await view("ab")).turns,after.turns);
  const normal=await ok({action:"readDraft",detourId:id});
  assert.equal(normal.details.ab.confirmedTurns,undefined,"generic staff read does not project turn envelope");
  assert.equal(normal.details.ab.turnContextRevision,undefined);
  const markStale = () => save("ab",ab,guide.replace("เลี้ยวซ้าย","เบี่ยงซ้าย"),after.revision);
  if (process.env.QA_TURN_DURABLE_REVIEW === "1") {
    const { checkDurableReview } = await import("../tools/confirmed-turn-publication/check-durable.mjs");
    await checkDurableReview({ before, after: await view("ab"), reverse, view, stale: markStale });
  } else if (process.env.QA_PUBLIC_PROJECTION_PATH) {
    const { checkReviewedTurnPublication } = await import("./check-confirmed-turn-publication-qa.mjs");
    await checkReviewedTurnPublication({ before, after: await view("ab"), reverse, view, stale: markStale });
  } else {
    await markStale();
  }
  assert.deepEqual((await view("ab")).turns,[],"stale confirmation never projected");
  assert.deepEqual((await view("ba")).turns,reverse.turns,"reverse unaffected");
  console.log("Actual local Supabase Edge Runtime: packaged canonical parser, private synthetic confirm/reopen #1/#2/#3, foreign guest denied and stale/reverse isolation proved.");
}
