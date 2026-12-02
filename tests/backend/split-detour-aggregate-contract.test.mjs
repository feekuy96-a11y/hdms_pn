import assert from "node:assert/strict";
import { test } from "node:test";
import { draftFingerprint,parseDraftInput } from "../../supabase/functions/hdms-split-detour-drafts/contract.ts";
const op = "00000000-0000-4000-8000-000000000001";
const id = "D2-"+op;
const shared={name:"ชื่อทดสอบ",mode:"TWO_WAY",eventId:"EV-synthetic"};
test("list/create/update exact fields and protection against publication or use of legacy id",()=>{
  assert.deepEqual(parseDraftInput({action:"createDraft",operationId:op,shared}),{action:"createDraft",operationId:op,shared});
  assert.deepEqual(parseDraftInput({action:"listDrafts"}),{action:"listDrafts",limit:25,cursor:undefined});
  assert.throws(()=>parseDraftInput({action:"listDrafts",limit:51}));
  assert.throws(()=>parseDraftInput({action:"readDraft",detourId:"D-legacy"}));
  assert.throws(()=>parseDraftInput({action:"createDraft",operationId:op,shared:{...shared,status:"PUBLISHED"}}));
  assert.throws(()=>parseDraftInput({action:"updateDraftShared",detourId:id,expectedRevision:0,operationId:op,shared}));
});
test("normalized field identity is stable, changed direction/side/photo changes the SHA",async()=>{
  const normal=parseDraftInput({action:"createDraft",operationId:op,shared});
  const same=parseDraftInput({operationId:op,shared:{mode:"TWO_WAY",eventId:"EV-synthetic",name:" ชื่อทดสอบ "},action:"createDraft"});
  assert.equal(await draftFingerprint(normal),await draftFingerprint(same));
  const ab={action:"saveDraftDirection",detourId:id,direction:"ab",expectedRevision:1,operationId:op,
    details:{roadSide:"left",start:{coord:[101.1,6.8]},end:{coord:[101.2,6.9]},line:[[101.1,6.8],[101.2,6.9]]}};
  const png="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8Z6RYAAAAASUVORK5CYII=";
  const withPhoto={...ab,details:{...ab.details,start:{...ab.details.start,newPhoto:{mimeType:"image/png",dataBase64:png}}}};
  const original=await draftFingerprint(parseDraftInput(ab));
  assert.notEqual(original,await draftFingerprint(parseDraftInput(withPhoto)));
  assert.notEqual(original,await draftFingerprint(parseDraftInput({...ab,direction:"ba"})));
  assert.notEqual(original,await draftFingerprint(parseDraftInput({...ab,details:{...ab.details,roadSide:"right"}})));
  assert.throws(()=>parseDraftInput({...withPhoto,details:{...withPhoto.details,start:{...ab.details.start,url:"https://synthetic.invalid/a"}}}));
});

test("optional per-side fields normalize, validate ordered Google Maps anchors, and preserve operation identity",async()=>{
  const a=[101.1,6.8], b=[101.2,6.9];
  const details={start:{coord:b},end:{coord:a},line:[b,a],roadSide:"right"};
  const command={action:"saveDraftDirection",detourId:id,direction:"ba",expectedRevision:1,operationId:op,details};
  const url="https://www.google.com/maps/dir/?api=1&origin=6.9%2C101.2&destination=6.8%2C101.1";
  const enriched={...details,start:{coord:b,photoCoord:[101.21,6.91],area:{subdistrict:" บานา ",district:"เมืองปัตตานี",province:"ปัตตานี"}},durationMinutes:25,surfaceCondition:"ลาดยาง",googleMapsUrl:url};
  const parsed=parseDraftInput({...command,details:enriched});
  assert.deepEqual(parsed.details.start.photoCoord,[101.21,6.91]);
  assert.equal(parsed.details.start.area.subdistrict,"บานา");
  assert.equal(parsed.details.durationMinutes,25);
  assert.equal(parsed.details.googleMapsUrl,url);
  assert.notEqual(await draftFingerprint(parsed),await draftFingerprint(parseDraftInput(command)));
  assert.equal(parseDraftInput({...command,details:{...details,start:{coord:b,area:null},googleMapsUrl:null}}).details.start.area,null);
  for(const patch of [{googleMapsUrl:url.replace("origin=6.9","origin=6.8")},{googleMapsUrl:"https://maps.app.goo.gl/test"},{googleMapsUrl:url+"&origin_place_id=other"},{durationMinutes:0},{durationMinutes:1.5},{start:{coord:b,area:{extra:"wrong"}}},{start:{coord:b,photoCoord:[101,95]}}]) {
    assert.throws(()=>parseDraftInput({...command,details:{...enriched,...patch}}));
  }
});
