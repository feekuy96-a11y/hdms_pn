import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalSplitDraftProxy, DRAFT_API_PATH } from "../../scripts/local-split-detour-drafts-proxy.mjs";

test("owner bridge returns scoped metadata for both sides while stripping unknown fields and rejecting invalid values",async()=>{
  const detourId="D2-00000000-0000-4000-8000-000000000001";
  const a=[101.1,6.8], b=[101.2,6.9];
  const reverse="https://maps.google.com/maps/dir/?api=1&origin=6.9,101.2&destination=6.8,101.1";
  const ab={start:{coord:a},end:{coord:b},line:[a,b],roadSide:"left",surfaceCondition:"ลาดยาง",durationMinutes:12};
  const ba={start:{coord:b,photoCoord:[101.3,6.91],area:{province:"ปัตตานี",privateValue:"ignore"},photoPath:"ignore"},
    end:{coord:a},line:[b,a],roadSide:"right",durationMinutes:9,surfaceCondition:"คอนกรีต",googleMapsUrl:reverse,secret:"ignore"};
  let details={ab,ba};
  const handler=createLocalSplitDraftProxy({port:3146,projectUrl:"https://stub-local.supabase.co/",publishableKey:"stub",machineCode:"W".repeat(43),
    fetcher:async()=>Response.json({detourId,revision:2,shared:{name:"สมมุติ",mode:"TWO_WAY",status:"DRAFT"},details})});
  async function call() {
    const result={};
    await handler({method:"POST",url:DRAFT_API_PATH,socket:{remoteAddress:"127.0.0.1"},
      headers:{host:"127.0.0.1:3146",origin:"http://127.0.0.1:3146","sec-fetch-site":"same-origin","x-hdms-local":"1","content-type":"application/json"},
      async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify({action:"readDraft",detourId}));}},
    {writeHead(status){result.status=status;this.headersSent=true;},end(value){result.body=JSON.parse(value);}});
    return result;
  }
  const actual=await call();
  assert.equal(actual.status,200);
  assert.deepEqual(actual.body.details.ab,ab);
  assert.equal(actual.body.details.ba.start.area.province,"ปัตตานี");
  assert.deepEqual(actual.body.details.ba.start.photoCoord,[101.3,6.91]);
  assert.equal(actual.body.details.ba.durationMinutes,9);
  assert.equal(actual.body.details.ba.surfaceCondition,"คอนกรีต");
  assert.equal(actual.body.details.ba.googleMapsUrl,reverse);
  assert.doesNotMatch(JSON.stringify(actual.body),/privateValue|photoPath|secret|ignore/);
  for (const patch of [{durationMinutes:1.5},{surfaceCondition:"x".repeat(501)},
    {googleMapsUrl:reverse.replace("origin=6.9","origin=6.8")},{googleMapsUrl:"https://unexpected.invalid"},
    {start:{coord:b,photoCoord:[101.3,95]}},{start:{coord:b,area:["ปัตตานี"]}}]) {
    details={ab,ba:{...ba,...patch}};
    const bad=await call();
    assert.equal(bad.status,502);
    assert.deepEqual(bad.body,{error:"unavailable"});
  }
});
