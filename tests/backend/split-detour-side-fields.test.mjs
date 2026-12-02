import assert from "node:assert/strict";
import { test } from "node:test";
import { makeDraftHandler } from "../../supabase/functions/hdms-split-detour-drafts/handler.ts";

test("reopen preserves per-side metadata; old clients omit it; null clears it without touching the other side",async()=>{
  const code="Z".repeat(43), uuid=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
  const detourId="D2-"+uuid(99), a=[101.1,6.8], b=[101.2,6.9], moved=[101.23,6.92];
  const left={start:{coord:a,area:{province:"ปัตตานี"}},end:{coord:b},line:[a,b],roadSide:"left",durationMinutes:17,surfaceCondition:"หินคลุก"};
  const ba={start:{coord:b},end:{coord:a},line:[b,a],roadSide:"right"};
  const state={detourId,revision:1,shared:{name:"ทางเลี่ยงทดสอบ",mode:"TWO_WAY",status:"DRAFT"},details:{ab:left}};
  const handler=makeDraftHandler(code,()=>({
    rpc:async(p)=>{
      if(p.p_action==="probe")return {pending:true};
      if(p.p_action==="readDraft")return state;
      assert.equal(p.p_action,"saveDraftDirection");
      state.details[p.p_direction]=JSON.parse(JSON.stringify(p.p_payload));
      ++state.revision;
      return {snapshot:state,applied:true};
    },
    photos:{upload:async()=>assert.fail("no upload expected"),sign:async()=>assert.fail("no photo expected"),remove:async()=>{}},
  }));
  const call=body=>handler(new Request("https://fixture.invalid/edge",{method:"POST",
    headers:{"x-hdms-staff-code":code},body:JSON.stringify(body)}));
  const save=(details,n)=>call({action:"saveDraftDirection",detourId,direction:"ba",operationId:uuid(n),expectedRevision:state.revision,details});
  const good="https://maps.google.com/maps/dir/?api=1&origin=6.9,101.2&destination=6.8,101.1";
  const photoCoord=[101.24,6.93];
  let r=await save({...ba,start:{coord:b,photoCoord,area:{province:"ปัตตานี"}},durationMinutes:31,surfaceCondition:"ลาดยาง",googleMapsUrl:good},1);
  assert.equal(r.status,200);
  let saved=(await call({action:"readDraft",detourId}).then(r=>r.json())).details;
  assert.deepEqual(saved.ba.start.photoCoord,photoCoord);
  assert.equal(saved.ba.start.area.province,"ปัตตานี");
  assert.equal(saved.ba.durationMinutes,31);
  assert.equal(saved.ba.googleMapsUrl,good);
  r=await save(ba,2);
  assert.equal(r.status,200);
  assert.equal((await r.json()).details.ba.surfaceCondition,"ลาดยาง");
  const changed={...ba,start:{coord:moved},line:[moved,a]};
  r=await save(changed,3);
  assert.equal(r.status,400);
  r=await save({...changed,start:{coord:moved,photoCoord:null,area:null},durationMinutes:null,surfaceCondition:null,googleMapsUrl:null},4);
  assert.equal(r.status,200);
  saved=(await r.json()).details;
  assert.deepEqual(saved.ba,{...changed,start:{coord:moved},end:{coord:a}});
  assert.deepEqual(saved.ab,left);
});
