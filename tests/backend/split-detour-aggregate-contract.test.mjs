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
