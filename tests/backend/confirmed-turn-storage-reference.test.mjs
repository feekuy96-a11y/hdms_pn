import assert from "node:assert/strict";
import { test } from "node:test";
import {buildTurnContext,preserveConfirmedTurns,validateConfirmedTurnBatch} from "../../lib/confirmed-turn-storage-reference.ts";
const context={routeId:"D2-fixture",direction:"FORWARD",routeRevision:7,sourceAdvice:"1. เริ่ม\n4. เลี้ยวซ้าย\n7. เลี้ยวขวา",
  line:[[101,6],[101.01,6],[101.02,6]],
  steps:[{number:1,instruction:"เริ่ม",maneuver:"start"},{number:4,instruction:"เลี้ยวซ้าย",maneuver:"LEFT"},
    {number:7,instruction:"เลี้ยวขวา",maneuver:"RIGHT"}]};
async function batch(ctx=context, turns=[[4,[101.005,6.00005]],[7,[101.015,6.00006]]]){
  const {stepId,contextFingerprint}=await buildTurnContext(ctx);
  return {version:1,routeId:ctx.routeId,direction:ctx.direction,contextFingerprint,confirmation:"VERIFIED",
    turns:turns.map(([number,coordinate])=>({id:stepId(number),number,coordinate}))};
}
test("exact identities and confirmed coordinates kept; no renumber, line editing or snapping",async()=>{
  const draft=await batch();
  const output=await validateConfirmedTurnBatch(context,draft);
  assert.deepEqual(output,draft);
  assert.deepEqual(output.turns.map(x=>x.number),[4,7]);
  assert.deepEqual(output.turns[0].coordinate,[101.005,6.00005]);
  for(const key of ["routeId","direction","contextFingerprint","confirmation"]) await assert.rejects(
    validateConfirmedTurnBatch(context,{...draft,[key]:"other"}),/invalid_batch/);
  const invalids=[
    await batch(context,[[1,[101.005,6]]]), await batch(context,[[2,[101.005,6]]]),
    await batch(context,[[4,[101.006,6]],[4,[101.008,6]]]),
    await batch(context,[[7,[101.006,6]],[4,[101.008,6]]]),
    await batch(context,[[4,[101.017,6]],[7,[101.005,6]]]),
    await batch(context,[[4,[101.005,6.01]]]), await batch(context,[[4,[101,6]]]),
  ];
  for(const invalid of invalids)await assert.rejects(validateConfirmedTurnBatch(context,invalid),/invalid_/);
  const loop={...context,line:[[101,6],[101.02,6],[101,6]]};
  await assert.rejects(validateConfirmedTurnBatch(loop,await batch(loop,[[4,[101.005,6]]])),/invalid_route_order/);
});
test("legacy omission preserves; stale after text/geometry/revision and no automatic revival",async()=>{
  const next={guidance:context.sourceAdvice,line:context.line,start:{photoPath:"private/ab/start",caption:"keep"},routeNote:"same"};
  const saved=await preserveConfirmedTurns(context,next,undefined,await batch());
  assert.deepEqual(await preserveConfirmedTurns(context,next,saved.confirmedTurns),saved);
  await assert.rejects(preserveConfirmedTurns({...context,direction:"REVERSE"},next,saved.confirmedTurns),/invalid_previous_scope/);
  await assert.rejects(preserveConfirmedTurns(context,{confirmedTurns:undefined},saved.confirmedTurns),/use_explicit_confirmation/);
  for(const ctx of [
    {...context,sourceAdvice:context.sourceAdvice+"\n"}, {...context,routeRevision:8}, {...context,line:[[101,6],[101.01,6.00001],[101.02,6]]},
    {...context,steps:context.steps.map(s=>s.number===7?{...s,instruction:"เปลี่ยน"}:s)},
  ]){
    const changed=await preserveConfirmedTurns(ctx,next,saved.confirmedTurns);
    assert.equal(changed.confirmedTurns.status,"STALE");
    assert.deepEqual(changed.confirmedTurns.batch,saved.confirmedTurns.batch);
    assert.deepEqual(changed.start,next.start);
    assert.equal((await preserveConfirmedTurns(context,next,changed.confirmedTurns)).confirmedTurns.status,"STALE");
    const replacement=await preserveConfirmedTurns(ctx,next,changed.confirmedTurns,await batch(ctx));
    assert.equal(replacement.confirmedTurns.status,"CURRENT");
  }
});
test("optional real PostgreSQL JSONB fixture round trip keeps reverse isolated and media untouched",{
  skip:!process.env.PGLITE_MODULE,
},async()=>{
  const {PGlite}=await import(process.env.PGLITE_MODULE);const db=new PGlite();
  try {
    await db.exec("create table direction_fixture(direction text primary key, details jsonb not null)");
    const forward={line:context.line,start:{photoPath:"fixture/ab/start"},end:{photoPath:"fixture/ab/end"}};
    const back={...context,direction:"REVERSE",line:[...context.line].reverse()};
    const reverse={line:back.line,start:{photoPath:"fixture/ba/start"},end:{photoPath:"fixture/ba/end"}};
    const ab=await preserveConfirmedTurns(context,forward,undefined,await batch());
    const ba=await preserveConfirmedTurns(back,reverse,undefined,await batch(back,[[4,[101.015,6]],[7,[101.005,6]]]));
    await db.query("insert into direction_fixture values ('ab',$1),('ba',$2)",[JSON.stringify(ab),JSON.stringify(ba)]);
    const read=async side=>(await db.query("select details from direction_fixture where direction=$1",[side])).rows[0].details;
    const previous=await read("ab");
    const omitted=await preserveConfirmedTurns(context,forward,previous.confirmedTurns);
    await db.query("update direction_fixture set details=$1 where direction='ab'",[JSON.stringify(omitted)]);
    assert.deepEqual(await read("ab"),ab);assert.deepEqual(await read("ba"),ba);
    const changed=await preserveConfirmedTurns({...context,routeRevision:8},forward,previous.confirmedTurns);
    await db.query("update direction_fixture set details=$1 where direction='ab'",[JSON.stringify(changed)]);
    assert.equal((await read("ab")).confirmedTurns.status,"STALE");
    assert.deepEqual((await read("ab")).start,forward.start);assert.deepEqual(await read("ba"),ba);
  } finally {await db.close();}
});
