import test from "node:test";
import assert from "node:assert/strict";
import { createDirectFocusOperations } from "../../supabase/functions/_shared/direct-focus-operations.mjs";
import { createDirectFocusPostgres } from "../../supabase/functions/_shared/direct-focus-postgres.mjs";
const scope={routeId:"DT-synthetic",direction:"FORWARD"};
const owner={userId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"};
const row={id:scope.routeId,is_active:true,direction_mode:"TWO_WAY",geometry_revision:3,explicit_line:[[101.1,6.8],[101.2,6.8]],
  description:"=== ทิศทางขาไป: จุด A → จุด B ===\n1. จุด A\n2. เลี้ยวซ้ายที่แยก\n3. กลับรถที่จุดกลับรถ\n4. จุด B"};
test("verified existing-route scope creates only the explicit U-turn and receipt for one chosen direction",async()=>{
  let data={slot:null,receipt:null,slotVersion:0,receiptVersion:0},witness="a".repeat(64),writes=0,allocations=0;
  const op=createDirectFocusOperations({makeSlotId:()=>{allocations++;return "FT-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";}});
  const store={transaction:async (opts,work)=>work({
    authorizeOwnerScope:(who,key)=>who===owner&&JSON.stringify(key)===JSON.stringify(scope),
    readExactPublishedRoute:()=>row,readEligibilityWitness:()=>witness,readDirectSlotAndReceipt:()=>data,
    commitDirectBoth:change=>{
      assert.equal(opts.isolation,"SERIALIZABLE");
      assert.equal(change.expectedSlotVersion,data.slotVersion);
      assert.equal(change.expectedReceiptVersion,data.receiptVersion);
      writes++;data={slot:change.slot,receipt:change.receipt,slotVersion:data.slotVersion+1,receiptVersion:data.receiptVersion+1};
      return {draftVersion:data.slotVersion,receiptVersion:data.receiptVersion};
    },
  })};
  const preview=await op.prepare({owner,scope,store});
  assert.equal(preview.status,"ready");
  assert.equal(allocations,0); assert.equal(writes,0);
  const turn=preview.steps.find(s=>s.maneuver==="U_TURN");
  const command={...scope,publicStepId:turn.publicStepId,maneuver:turn.maneuver,coordinate:[101.15,6.80001],
    publicRevision:preview.publicRevision,boundStaffFingerprint:preview.boundStaffFingerprint,
    expectedDraftVersion:0,expectedReceiptVersion:0};
  assert.equal((await op.save({enabled:true,owner:{},command,store})).status,"denied");
  assert.equal((await op.save({enabled:true,owner,command:{...command,direction:"REVERSE"},store})).status,"denied");
  assert.equal((await op.save({enabled:true,owner,command:{...command,maneuver:"LEFT"},store})).status,"invalid");
  assert.equal(writes,0); assert.equal(allocations,0);
  assert.equal((await op.save({enabled:true,owner,command,store})).status,"published");
  assert.equal(writes,1); assert.equal(allocations,1);
  const visible=await op.publicRead({scope,revision:preview.publicRevision,store});
  assert.deepEqual(visible.turns,[{id:turn.publicStepId,number:3,coordinate:command.coordinate}]);
  assert.equal(data.slot.batch.turns.length,1);
  witness="b".repeat(64);
  assert.equal(await op.publicRead({scope,revision:preview.publicRevision,store}),null);
});
test("driver adapter reuses the exact transaction and throws rather than partially acknowledging both CAS writes",async()=>{
  const phases=[];
  const raw={query:async(sql,params)=>{
    phases.push([sql,params]);
    if(sql.includes("into hdms_focus_direct.slot"))return {rows:[{slot_version:"1"}]};
    if(sql.includes("into hdms_focus_direct.receipt"))return {rows:[]};
    return {rows:[{"?column?":1}]};
  }};
  const fake={transaction:async(options,op)=>{assert.equal(options.isolation,"SERIALIZABLE");return op(raw);}};
  const transport=createDirectFocusPostgres({db:fake,readEligibilityWitness:async ({tx,key})=>{
    assert.equal(tx,raw);assert.deepEqual(key,scope);return "a".repeat(64);
  }});
  await assert.rejects(transport.transaction({isolation:"SERIALIZABLE",readOnly:false},async tx=>{
    assert.equal(await tx.authorizeOwnerScope(owner,scope),true);
    assert.equal(await tx.readEligibilityWitness(scope),"a".repeat(64));
    return tx.commitDirectBoth({scope,slot:{id:"FT-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",batch:{}},
      receipt:{},expectedSlotVersion:0,expectedReceiptVersion:0});
  }),/receipt_cas/);
  assert.equal(phases.length,3);assert.match(phases[1][0],/on conflict/);assert.match(phases[2][0],/on conflict/);
});
