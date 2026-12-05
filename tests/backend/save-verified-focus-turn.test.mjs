import test from "node:test";
import assert from "node:assert/strict";
import { buildTurnContext } from "../../lib/confirmed-turn-storage-reference.ts";
import { buildExactPublishedTurnContext } from "../../lib/confirmed-turn-public-context.mjs";
import { projectPublicConfirmedTurns, readPublicConfirmedTurns } from "../../lib/public-confirmed-turn-projection.ts";
import { bindStaffFingerprint } from "../../supabase/functions/_shared/confirmed-turn-publication-postgres.mjs";
import { saveVerifiedFocusTurn } from "../../supabase/functions/_shared/save-verified-focus-turn.mjs";

const routeId="DT-turn-fixture";
const draftId="D2-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const forward="1. จุด A\n2. เลี้ยวซ้ายที่แยกแรก\n3. กลับรถที่จุดกลับรถ\n4. เลี้ยวขวาที่แยกท้าย\n5. จุด B";
const reverse="1. จุด B\n2. เลี้ยวขวาที่แยกแรก\n3. กลับรถที่จุดกลับรถ\n4. เลี้ยวซ้ายที่แยกท้าย\n5. จุด A";
const description=`=== ทิศทางขาไป: จุด A → จุด B ===\n${forward}\n\n=== ทิศทางขากลับ: จุด B → จุด A ===\n${reverse}`;
const note=(guidance,man,index)=>({number:index+2,instruction:guidance.split("\n")[index+1].slice(3),maneuver:man});
const witness="1".repeat(64);
const owner="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

async function fixture(direction) {
  const forwardOnly=direction==="FORWARD";
  const line=forwardOnly?[[101.10,6.8],[101.18,6.8]]:[[101.18,6.8],[101.10,6.8]];
  const steps=(forwardOnly?["LEFT","U_TURN","RIGHT"]:["RIGHT","U_TURN","LEFT"]).map((m,i)=>note(forwardOnly?forward:reverse,m,i));
  const authoritative={routeId:draftId,routeRevision:2,direction,line,steps,sourceAdvice:forwardOnly?forward:reverse};
  const raw=await buildTurnContext(authoritative);
  const context=await buildExactPublishedTurnContext({id:routeId,direction_mode:"TWO_WAY",description,
    geometry_revision:2,explicit_line:line},{routeId,direction});
  assert.deepEqual(context.guidance.map(p=>p.maneuver),steps.map(p=>p.maneuver));
  const bound=await bindStaffFingerprint(witness,raw.contextFingerprint);
  const c=(lon)=>[lon,6.8];
  const left={id:raw.stepId(2),number:2,coordinate:c(forwardOnly?101.12:101.16)};
  const right={id:raw.stepId(4),number:4,coordinate:c(forwardOnly?101.16:101.12)};
  const neverChangedOppositeSide={sealed:"other direction reviewed point"};
  let db={draftVersion:7,receiptVersion:5,publicContext:context,authoritative,publicLine:line,witness,
    previous:{status:"CURRENT",batch:{version:1,routeId:draftId,direction,confirmation:"VERIFIED",
      contextFingerprint:raw.contextFingerprint,turns:[left,right]}},
    receipt:{status:"REVIEWED",routeId,direction,publicRevision:context.revision,staffFingerprint:bound,
      draftId,approved:[{publicStepId:context.guidance[0].id,staffStepId:left.id,coordinate:left.coordinate}]},
    opposite:neverChangedOppositeSide};
  let failBeforeReceipt=false, writes=0;
  const store={async transaction(options,callback){
    assert.deepEqual(options,{isolation:options.readOnly?"REPEATABLE READ":"SERIALIZABLE",readOnly:options.readOnly});
    const transactional=structuredClone(db);
    const actual=await callback({
      authorizeOwnerScope:(who,scope)=>(typeof who==="string"?who:who?.userId)===owner && scope.routeId===routeId &&
        scope.draftId===draftId && scope.direction===direction,
      readCurrent:()=>transactional,
      readCurrentForUpdate:()=>transactional,
      commitBoth:({scope,draftVersion,receiptVersion,state,receipt})=>{
        assert.deepEqual(scope,{routeId,draftId,direction});
        assert.equal(draftVersion,transactional.draftVersion);
        assert.equal(receiptVersion,transactional.receiptVersion);
        assert.equal(options.readOnly,false);
        writes++; transactional.previous=state; transactional.draftVersion++;
        if (failBeforeReceipt) throw Error("fixture receipt CAS failed");
        transactional.receipt=receipt; transactional.receiptVersion++;
        return {draftVersion:transactional.draftVersion,receiptVersion:transactional.receiptVersion};
      },
    });
    db=transactional;
    return actual;
  }};
  const command=(number,coordinate)=>{
    const s=context.guidance.find(p=>p.number===number);
    return {routeId,draftId,direction,publicStepId:s.id,staffStepId:raw.stepId(number),
      maneuver:s.maneuver,coordinate,publicRevision:context.revision,boundStaffFingerprint:bound,
      expectedDraftVersion:db.draftVersion,expectedReceiptVersion:db.receiptVersion};
  };
  async function citizen(){
    const digest=await bindStaffFingerprint(db.witness,raw.contextFingerprint);
    const staff={draftId,direction,status:"CURRENT",confirmation:"VERIFIED",contextFingerprint:digest,
      guidance:steps.map(p=>({...p,id:raw.stepId(p.number)})),turns:db.previous.batch.turns};
    return readPublicConfirmedTurns(projectPublicConfirmedTurns(context,staff,db.receipt),context,"FOCUS");
  }
  return {store,command,citizen,db:()=>db,writeCount:()=>writes,failCommit:()=>{failBeforeReceipt=true;},
    changeWitness:()=>{db.witness="2".repeat(64);}};
}

test("one forward Save publishes only explicit U-turn, retaining current reviewed and private unreviewed points",async()=>{
  const f=await fixture("FORWARD");
  assert.deepEqual((await f.citizen()).turns.map(p=>p.number),[2]);
  const chosen=[101.14,6.80001]; // Synthetic operator coordinate, slightly off line. Must not snap.
  const result=await saveVerifiedFocusTurn({enabled:true,owner,command:f.command(3,chosen),store:f.store});
  assert.deepEqual(result,{status:"published",draftVersion:8,receiptVersion:6});
  assert.deepEqual((await f.citizen()).turns.map(t=>[t.number,t.maneuver]),[[2,"LEFT"],[3,"U_TURN"]]);
  assert.deepEqual((await f.citizen()).turns[1].coordinate,chosen);
  assert.deepEqual(f.db().previous.batch.turns.map(p=>p.number),[2,3,4]);
  assert.equal(f.db().opposite.sealed,"other direction reviewed point");
  assert.equal(f.writeCount(),1);
});

test("reverse ordinary turn preserves REVERSE scope; wrong kind/direction/auth or off-route input never writes",async()=>{
  const f=await fixture("REVERSE");
  let command=f.command(4,[101.11,6.80001]);
  for(const bad of [{...command,maneuver:"U_TURN"},{...command,coordinate:[0,1]}]){
    assert.equal((await saveVerifiedFocusTurn({enabled:true,owner,command:bad,store:f.store})).status,"invalid");
  }
  assert.equal((await saveVerifiedFocusTurn({enabled:true,owner,command:{...command,direction:"FORWARD"},store:f.store})).status,"denied");
  assert.equal((await saveVerifiedFocusTurn({enabled:true,owner:"foreign",command,store:f.store})).status,"denied");
  assert.equal((await saveVerifiedFocusTurn({owner,command,store:f.store})).status,"unavailable");
  assert.equal(f.writeCount(),0);
  assert.equal((await saveVerifiedFocusTurn({enabled:true,owner,command,store:f.store})).status,"published");
  assert.deepEqual((await f.citizen()).turns.map(t=>[t.number,t.maneuver]),[[2,"RIGHT"],[4,"LEFT"]]);
  assert.equal((await f.citizen()).direction,"REVERSE");
});

test("witness drift and conflicting version deny, and failed receipt CAS rolls back both instead of retrying",async()=>{
  const f=await fixture("FORWARD");
  const command=f.command(3,[101.14,6.8]);
  assert.equal((await saveVerifiedFocusTurn({enabled:true,owner,
    command:{...command,expectedReceiptVersion:6},store:f.store})).status,"conflict");
  f.failCommit();
  const old=structuredClone(f.db());
  assert.equal((await saveVerifiedFocusTurn({enabled:true,owner,command,store:f.store})).status,"reopen");
  assert.deepEqual(f.db(),old);
  f.changeWitness();
  assert.equal((await saveVerifiedFocusTurn({enabled:true,owner,command,store:f.store})).status,"conflict");
  assert.equal(f.writeCount(),1);
  assert.equal(await f.citizen(),null);
});

test("verified existing Supabase user can select a current U-turn then Save; missing separate capability cannot use Focus",async()=>{
  const {createOwnerFocusSaveHandler}=await import("../../supabase/functions/_shared/owner-focus-save-handler.mjs");
  const f=await fixture("FORWARD"), origin="https://hdms-owner-test.invalid";
  const handler=createOwnerFocusSaveHandler({enabled:true,ownerOrigin:origin,store:f.store,auth:{
    getUser:async token=>{
      if(!["focus-session-fixture","closure-session-fixture"].includes(token))return {error:true,data:null};
      return {data:{user:{id:owner,is_anonymous:false,app_metadata:token==="focus-session-fixture"
        ?{hdms_focus_operator:true}:{role:"road_closure_editor"}}},error:null};
    },
  }});
  const key={routeId,draftId,direction:"FORWARD"};
  const envelope={action:"PREVIEW",scope:key};
  const send=(body,token="focus-session-fixture",o=origin)=>new Request("https://edge-test.invalid/focus",
    {method:"POST",headers:{Origin:o,Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify(body)});
  assert.equal((await handler(send(envelope,"invalid-session-fixture"))).status,401);
  assert.equal((await handler(send(envelope,"closure-session-fixture"))).status,403);
  assert.equal((await handler(send(envelope,"focus-session-fixture","https://other.invalid"))).status,403);
  const res=await handler(send(envelope));
  assert.equal(res.status,200);
  assert.match(res.headers.get("Cache-Control"),/^no-store/);
  const preview=await res.json();
  assert.equal(preview.status,"ready");
  assert.deepEqual(preview.scope,key);
  assert.doesNotMatch(JSON.stringify(preview),new RegExp(owner));
  const turn=preview.steps.find(s=>s.maneuver==="U_TURN");
  assert.equal(turn.number,3);
  const post=await handler(send({action:"SAVE",command:{...key,maneuver:turn.maneuver,publicStepId:turn.publicStepId,
    staffStepId:turn.staffStepId,coordinate:[101.14,6.80001],publicRevision:preview.publicRevision,
    boundStaffFingerprint:preview.boundStaffFingerprint,expectedDraftVersion:preview.expectedDraftVersion,
    expectedReceiptVersion:preview.expectedReceiptVersion}}));
  assert.equal(post.status,200);
  assert.equal((await post.json()).status,"published");
  assert.deepEqual((await f.citizen()).turns.map(t=>[t.number,t.maneuver]),[[2,"LEFT"],[3,"U_TURN"]]);
  assert.equal(f.writeCount(),1);
});
