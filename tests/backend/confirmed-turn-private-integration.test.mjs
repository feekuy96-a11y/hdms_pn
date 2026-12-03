import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { makeDraftHandler } from "../../supabase/functions/hdms-split-detour-drafts/handler.ts";
import { createLocalSplitDraftProxy,DRAFT_API_PATH } from "../../scripts/local-split-detour-drafts-proxy.mjs";

const key="A".repeat(43);
const op=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const hash=n=>String(n).padStart(64,"0");
const nodeModule=process.env.PGLITE_MODULE;
const migrationNames=["20261202142500_private_split_detour_tables.sql","20261202142600_private_split_detour_rpc.sql",
  "20261203015500_private_confirmed_turn_writer.sql"];

test("private writer reopens exact turn numbers with revision and legacy omission guard",{skip:!nodeModule},async()=>{
  const {PGlite}=await import(nodeModule);
  const db=new PGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create table public.doh_flood_events(id text primary key);");
    for (const file of [...migrationNames,migrationNames.at(-1)]) await db.exec(await readFile(
      new URL("../../supabase/migrations/"+file,import.meta.url),"utf8"));
    await db.exec("set role anon");
    await assert.rejects(db.query("select public.doh_staff_split_confirmed_turn_write(null,null,null,null,null,null,null)"),/permission denied/);
    await db.exec("reset role;set role service_role");
    const value=async(sql,args)=>(await db.query(sql,args)).rows[0].data;
    const backend={
      rpc:p=>value("select public.doh_staff_split_detour_draft($1,$2,$3,$4,$5,$6,$7,$8) data",
        [p.p_action,p.p_id??null,p.p_expected??null,p.p_operation??null,p.p_fingerprint??null,
          p.p_payload===undefined?null:JSON.stringify(p.p_payload),p.p_direction??null,p.p_limit??25]),
      turnRpc:p=>value("select public.doh_staff_split_confirmed_turn_write($1,$2,$3,$4,$5,$6,$7) data",
        [p.p_id,p.p_direction,p.p_expected,p.p_turn_revision,p.p_operation,p.p_fingerprint,JSON.stringify(p.p_state)]),
      photos:{sign:async()=>{throw Error("turn read may not sign photos");}},
    };
    const enabled=makeDraftHandler(key,()=>backend,true),disabled=makeDraftHandler(key,()=>backend);
    const created=await backend.rpc({p_action:"createDraft",p_operation:op(1),p_fingerprint:hash(1),
      p_payload:{name:"ตัวอย่างสมมุติ",mode:"TWO_WAY"}});
    const id=created.snapshot.detourId;
    const photo=(stage,dir,slot)=>id+"/"+op(stage)+"/"+dir+"/"+slot;
    const line=[[101,6],[101.02,6]];
    const guidance="== หัวข้อ ==\n2. เลี้ยวซ้าย\n3. เลี้ยวขวา\n4. กลับรถ\nหมายเหตุ: ทดสอบ";
    // Stored prefix numbers are not identity: visible parser ordinals are 1,2,3.
    const direction=(dir)=>({roadSide:dir==="ab"?"left":"right",line:dir==="ab"?line:[...line].reverse(),guidance,
      start:{coord:dir==="ab"?line[0]:line[1],photoPath:photo(9,dir,"start"),caption:"ต้นทาง"},
      end:{coord:dir==="ab"?line[1]:line[0],photoPath:photo(9,dir,"end")},routeNote:"เก็บไว้"});
    const save=(dir,rev,n,payload=direction(dir))=>backend.rpc({p_action:"saveDraftDirection",p_id:id,p_direction:dir,
      p_expected:rev,p_operation:op(n),p_fingerprint:hash(n),p_payload:payload});
    assert.equal((await save("ab",1,2)).snapshot.revision,2);
    assert.equal((await save("ba",2,3)).snapshot.revision,3);
    const call=async(body,handler=enabled,headers={})=>{
      const r=await handler(new Request("http://127.0.0.1",{method:"POST",headers:{"x-hdms-staff-code":key,...headers},body:JSON.stringify(body)}));
      return {status:r.status,body:await r.json()};
    };
    const read=async(dir)=> (await call({action:"readTurnDraft",detourId:id,direction:dir})).body;
    assert.equal((await call({action:"readTurnDraft",detourId:id,direction:"ab"},disabled)).status,400);
    assert.equal((await call({action:"readTurnDraft",detourId:id,direction:"ab"},enabled,{origin:"https://untrusted.invalid"})).status,401);
    const initial=await read("ab");assert.deepEqual(initial.steps.map(s=>s.number),[1,2,3]);
    const mutation=(state,n,index,x)=>({action:"confirmTurnDraft",confirmation:"VERIFIED",detourId:id,direction:state.direction,
      expectedRevision:state.revision,contextFingerprint:state.contextFingerprint,operationId:op(n),stepId:state.steps[index].id,coordinate:[x,6]});
    assert.equal((await call(mutation(initial,11,0,101.005))).status,200);
    assert.equal((await call(mutation(await read("ab"),12,2,101.015))).status,200);
    const reverseView=await read("ba");
    assert.equal((await call(mutation(reverseView,13,0,101.016))).status,200);
    const reverseSnapshot=(await backend.rpc({p_action:"readDraft",p_id:id})).details.ba;
    const current=await read("ab");const [first,last]=current.turns;
    assert.equal((await call({...mutation(current,14,1,101.010),coordinate:[101.01,6.01]})).status,422);
    assert.equal((await call({...mutation(current,14,1,101.010),stepId:reverseView.steps[1].id})).status,422);
    assert.equal((await call({...mutation(current,14,1,101.010),contextFingerprint:reverseView.contextFingerprint})).status,409);
    assert.equal((await call(mutation(current,14,1,101.018))).status,422);
    const middle=mutation(current,14,1,101.010);
    const linked=(await call(middle)).body;
    assert.deepEqual(linked.turns.map(t=>t.number),[1,2,3]);
    assert.deepEqual([linked.turns[0],linked.turns[2]],[first,last]);
    assert.deepEqual((await call(middle)).body,linked,"idempotent same operation");
    assert.deepEqual(await read("ab"),linked);
    const omitted=await save("ab",linked.revision,15);
    assert.equal(omitted.snapshot.details.ab.turnContextRevision,1);
    assert.equal(omitted.snapshot.details.ab.start.photoPath,direction("ab").start.photoPath);
    assert.deepEqual(omitted.snapshot.details.ba,reverseSnapshot);
    assert.deepEqual((await read("ab")).turns,linked.turns);
    const clear={action:"clearTurnDraft",confirmation:"CLEAR",detourId:id,direction:"ab",
      expectedRevision:omitted.snapshot.revision,contextFingerprint:linked.contextFingerprint,operationId:op(16),stepId:linked.steps[1].id};
    assert.deepEqual((await call(clear)).body.turns,[first,last]);
    const newer=await read("ab");
    const edited=await save("ab",newer.revision,17,{...direction("ab"),guidance:guidance.replace("เลี้ยวซ้าย","เบี่ยงซ้าย")});
    assert.equal(edited.snapshot.details.ab.confirmedTurns.status,"STALE");
    assert.deepEqual(edited.snapshot.details.ba,reverseSnapshot);
    assert.deepEqual((await read("ab")).turns,[]);
    assert.equal((await call({...mutation(newer,18,1,101.01),expectedRevision:edited.snapshot.revision})).status,409);
    const restored=await save("ab",edited.snapshot.revision,19);
    assert.equal(restored.snapshot.details.ab.turnContextRevision,3);
    assert.deepEqual((await read("ab")).turns,[]);
    assert.deepEqual((await read("ba")).turns.map(t=>t.number),[1]);
  } finally {await db.close();}
});

test("configured loopback is additionally gated for confirmed turn actions",async()=>{
  let upstream=0;
  const id="D2-"+op(1);
  const request={method:"POST",url:DRAFT_API_PATH,socket:{remoteAddress:"127.0.0.1"},headers:{
    host:"127.0.0.1:3212",origin:"http://127.0.0.1:3212","sec-fetch-site":"same-origin","x-hdms-local":"1","content-type":"application/json",
  },async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify({action:"readTurnDraft",detourId:id,direction:"ab"}));}};
  const opts={port:3212,projectUrl:"https://example.supabase.co",publishableKey:"fixture",machineCode:key,
    fetcher:async()=>{upstream++;return Response.json({detourId:id,direction:"ab",revision:1,routeRevision:1,
      contextFingerprint:"a".repeat(64),steps:[],turns:[],private:"not forwarded"});}};
  const call=async(proxy,req=request)=>{
    const out={};await proxy(req,{writeHead(status){out.status=status;this.headersSent=true;},end(body){out.body=JSON.parse(body);}});return out;
  };
  assert.equal((await call(createLocalSplitDraftProxy(opts))).status,400);
  assert.equal(upstream,0);
  const enabled=createLocalSplitDraftProxy({...opts,enableTurns:true});
  assert.equal((await call(enabled,{...request,headers:{...request.headers,origin:"https://foreign.invalid"}})).status,403);
  const reply=await call(enabled);
  assert.equal(reply.status,200);assert.equal(reply.body.private,undefined);assert.equal(upstream,1);
});
