import test from "node:test";
import assert from "node:assert/strict";
import { createConfirmedTurnPublicationRoutes } from "../../supabase/functions/_shared/confirmed-turn-publication-routes.mjs";
import { createConfirmedTurnPublicationPostgres } from "../../supabase/functions/_shared/confirmed-turn-publication-postgres.mjs";
const ownerOrigin="https://owner-test.invalid";
const key={routeId:"DT-public-3",direction:"FORWARD"};
const revision="a".repeat(64), fingerprint="b".repeat(64);
const draftId="D2-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const point=[101.3,6.9];
const publicStep={id:"public-two",number:2,maneuver:"LEFT",instruction:"เลี้ยวซ้าย"};
const context={...key,revision,state:"PUBLISHED",guidance:[publicStep]};
const staff={draftId,direction:key.direction,status:"CURRENT",confirmation:"VERIFIED",contextFingerprint:fingerprint,
  guidance:[{...publicStep,id:"staff-two"}],turns:[{id:"staff-two",number:2,coordinate:point}]};
const command={action:"REVIEW",...key,expectedVersion:0,publicRevision:revision,staffFingerprint:fingerprint,draftId,stepIds:[publicStep.id]};
const u="https://public-test.invalid/focus?"+new URLSearchParams({...key,revision});
function send(data, origin=ownerOrigin) {
  return new Request(ownerOrigin+"/review",{method:"POST",headers:{Origin:origin,"Sec-Fetch-Site":"same-origin",
    "x-hdms-owner-request":"1","Content-Type":"application/json"},body:JSON.stringify(data)});
}

test("owner only requests existing selection, never chooses coordinates; disabled reader never calls backend",async()=>{
  let receipt, checked=0;
  const store={
    review:async (who,scope,expected,privateId,decide)=>{
      assert.equal(who,"verified-owner");assert.deepEqual(scope,key);assert.equal(expected,0);assert.equal(privateId,draftId);
      receipt=decide({context,staff});return receipt ? {version:1}:null;
    },
    currentRead:async()=>{checked++;return {snapshot:{context,staff},receipt};},
  };
  const cfg={ownerEnabled:true,publicEnabled:false,ownerOrigin,store,verifyReviewer:async()=>"verified-owner"};
  const routes=createConfirmedTurnPublicationRoutes(cfg);
  assert.equal((await routes.owner(send(command,"https://foreign.invalid"))).status,403);
  assert.equal((await routes.owner(send({...command,coordinate:[0,1]}))).status,400);
  assert.equal((await routes.owner(send({...command,stepIds:["unconfirmed"]}))).status,409);
  assert.equal((await routes.owner(send(command))).status,200);
  assert.deepEqual(receipt.approved[0].coordinate,point);
  assert.equal(await (await routes.publicRead(new Request(u))).json(),null);
  assert.equal(checked,0);
  const active=createConfirmedTurnPublicationRoutes({...cfg,publicEnabled:true});
  const result=await active.publicRead(new Request(u));
  assert.match(result.headers.get("cache-control"),/^no-store/);
  const payload=await result.json();
  assert.deepEqual(payload.turns,[{id:"public-two",number:2,coordinate:point}]);
  assert.doesNotMatch(JSON.stringify(payload),/staff-two|D2-|เลี้ยวซ้าย/);
  receipt=null;
  assert.equal(await (await active.publicRead(new Request(u))).json(),null);
});

test("production-shaped transactions skip ineligible, mismatching geometry and unauthorized writes",async()=>{
  let allows=false, written=0, resolved=0, storedVersion=0;
  const frame=[];
  const db={transaction:async (scope,op)=>{
    frame.push(scope);
    return op({query:async (sql,params)=>{
      assert.ok(Array.isArray(params));
      if (sql.includes("from hdms_turn_publication.review_receipts")) return {rows:storedVersion?[{review_version:storedVersion,review_state:"WITHDRAWN"}]:[]};
      if (sql.includes("from public.doh_detour_routes")) return {rows:[{id:key.routeId,explicit_line:[[101.1,6.8],[101.2,6.9]]}]};
      if (sql.includes("from hdms_private")) return {rows:[{id:draftId,line:[[101.2,6.9],[101.1,6.8]]}]};
      written++;
      return {rows:[]};
    }});
  }};
  const s=createConfirmedTurnPublicationPostgres({db,resolveCurrent:async()=>{resolved++;return {context,staff};},
    authorizeReviewer:async()=>allows});
  const decide=value=>value?.staff??undefined;
  await s.review("verified-owner",key,0,draftId,decide);
  allows=true;
  await s.review("verified-owner",key,0,draftId,decide);
  assert.equal(written,0);assert.equal(resolved,0);
  storedVersion=2;
  await s.review("verified-owner",key,1,draftId,decide);
  await s.currentRead(key);
  assert.deepEqual(frame.at(-1),{isolation:"REPEATABLE READ",readOnly:true});
  assert.equal(written,0);assert.equal(resolved,0);
});
