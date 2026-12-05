import test from "node:test";
import assert from "node:assert/strict";
import { createConfirmedTurnPublicationPostgres } from "../../supabase/functions/_shared/confirmed-turn-publication-postgres.mjs";
import { createConfirmedTurnPublicationRoutes } from "../../supabase/functions/_shared/confirmed-turn-publication-routes.mjs";

const key = {routeId:"DT-A",direction:"FORWARD"};
const draftId = "D2-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const revision = "a".repeat(64), originalStaffFingerprint = "b".repeat(64);
const witness1 = "c".repeat(64), witness2 = "d".repeat(64);
const line = [[101.2,6.8],[101.3,6.9]];
const step = {id:"public-two",number:2,maneuver:"LEFT",instruction:"เลี้ยวซ้าย"};
const publicContext = {...key,revision,state:"PUBLISHED",guidance:[step]};
const staff = {draftId,direction:key.direction,status:"CURRENT",confirmation:"VERIFIED",
  contextFingerprint:originalStaffFingerprint,guidance:[{...step,id:"staff-two"}],
  turns:[{id:"staff-two",number:2,coordinate:[101.25,6.85]}]};
const ownerOrigin = "https://owner-test.invalid";
const publicOrigin = "https://citizen-test.invalid";
const fixtureOwner = (body) => new Request(ownerOrigin+"/review",{method:"POST",
  headers:{Origin:ownerOrigin,"Sec-Fetch-Site":"same-origin","x-hdms-owner-request":"1","Content-Type":"application/json"},
  body:JSON.stringify(body)});
const fixtureRead = () => new Request("https://reader-test.invalid/focus?"+new URLSearchParams({...key,revision}),
  {headers:{Origin:publicOrigin}});

function fixture({binding=true}={}) {
  let stored=null, witness=witness1, auth=true, writes=0;
  const constraints=[];
  const frames = new WeakMap();
  const db = {
    async transaction(mode, execute) {
      constraints.push(mode);
      const frame = {witness,stored};
      const tx = {async query(sql,params) {
        if (sql.includes("from hdms_turn_publication.review_receipts")) return {rows:frame.stored?[frame.stored]:[]};
        if (sql.includes("from public.doh_detour_routes")) return {rows:[{id:key.routeId,explicit_line:line}]};
        if (sql.includes("from hdms_private")) return {rows:[{id:draftId,line}]};
        assert.equal(mode.readOnly,false);
        assert.equal(mode.isolation,"SERIALIZABLE");
        const [public_detour_id,direction,review_state,public_revision,staff_draft_id,staff_context_fingerprint,approved,expected]=params;
        if (expected===undefined) assert.equal(stored,null);
        else assert.equal(expected,stored?.review_version);
        const review_version=expected===undefined?1:expected+1;
        stored={public_detour_id,direction,review_state,public_revision,staff_draft_id,staff_context_fingerprint,
          review_version,approved_turns:approved?JSON.parse(approved):null};
        writes++;
        return {rows:[{review_version}]};
      }};
      frames.set(tx,frame);
      try { return await execute(tx); } finally { frames.delete(tx); }
    },
  };
  const store = createConfirmedTurnPublicationPostgres({db,resolveCurrent:async()=>({context:publicContext,staff}),
    authorizeReviewer:async ({reviewer})=>auth&&reviewer==="synthetic-reviewed-owner",
    readEligibilityWitness:binding ? async ({tx,key:received})=>{
      assert.deepEqual(received,key);
      assert.ok(frames.has(tx),"witness must use the same tx and exact direction as review/read");
      return frames.get(tx).witness;
    } : undefined,
  });
  const config={ownerOrigin,approvedPublicOrigin:publicOrigin,store,verifyReviewer:async()=>"synthetic-reviewed-owner"};
  const routes=createConfirmedTurnPublicationRoutes({...config,ownerEnabled:true,publicEnabled:true});
  return {routes,off:createConfirmedTurnPublicationRoutes(config),setWitness:value=>{witness=value;},
    setAuth:value=>{auth=value;},exactStored:()=>stored,writes:()=>writes,constraints,
    makeLegacyReceipt:()=>{stored={public_detour_id:key.routeId,direction:key.direction,review_version:1,review_state:"REVIEWED",
      public_revision:revision,staff_draft_id:draftId,staff_context_fingerprint:originalStaffFingerprint,
      approved_turns:[{publicStepId:step.id,staffStepId:"staff-two",coordinate:[101.25,6.85]}]};}};
}
const preview = f => f.routes.owner(fixtureOwner({action:"PREVIEW",...key,draftId}));
const command = (staffFingerprint,expectedVersion=0) => fixtureOwner({action:"REVIEW",...key,expectedVersion,
  publicRevision:revision,staffFingerprint,draftId,stepIds:[step.id]});

test("monotonic history hides old receipt after restored value; stale owner preview cannot republish",async()=>{
  const f=fixture();
  const before=await (await preview(f)).json();
  assert.equal(before.version,0);
  assert.notEqual(before.staffFingerprint,originalStaffFingerprint);
  assert.equal((await f.routes.owner(command(before.staffFingerprint))).status,200);
  const shown=await f.routes.publicRead(fixtureRead());
  assert.match(shown.headers.get("cache-control"),/^no-store/);
  const publicBody=await shown.json();
  assert.deepEqual(publicBody,{version:1,...key,revision,turns:[{id:step.id,number:2,coordinate:[101.25,6.85]}]});
  assert.notEqual(f.exactStored().staff_context_fingerprint,witness1);

  // #305 proves an actual database change+restore advances—not resets—the authoritative witness.
  // Public guidance, coordinates and their canonical hash intentionally remain identical here.
  f.setWitness(witness2);
  assert.equal(await (await f.routes.publicRead(fixtureRead())).json(),null);
  const after=await (await preview(f)).json();
  assert.equal(after.publicRevision,before.publicRevision);
  assert.notEqual(after.staffFingerprint,before.staffFingerprint);
  assert.equal(after.steps[0].selected,false);
  assert.equal((await f.routes.owner(command(before.staffFingerprint,1))).status,409);
  assert.equal(f.writes(),1);
  assert.equal((await f.routes.owner(command(after.staffFingerprint,1))).status,200);
  assert.equal((await (await f.routes.publicRead(fixtureRead())).json()).turns[0].number,2);
  assert.ok(f.constraints.some(o=>o.isolation==="REPEATABLE READ"&&o.readOnly));
  assert.ok(f.constraints.some(o=>o.isolation==="SERIALIZABLE"&&!o.readOnly));
});

test("legacy receipt and missing or invalid authoritative witness fail closed; owner can withdraw",async()=>{
  const f=fixture();
  f.makeLegacyReceipt();
  assert.equal(await (await f.routes.publicRead(fixtureRead())).json(),null);
  for (const bad of [undefined,null,"none","F".repeat(64),{hash:witness1}]) {
    f.setWitness(bad);
    assert.equal((await (await preview(f)).json()).current,false);
    assert.equal((await f.routes.owner(command(originalStaffFingerprint,1))).status,409);
    assert.equal(await (await f.routes.publicRead(fixtureRead())).json(),null);
  }
  assert.equal(f.writes(),0);
  f.setAuth(false);
  const withdraw=()=>fixtureOwner({action:"WITHDRAW",...key,expectedVersion:1});
  assert.equal((await f.routes.owner(withdraw())).status,409);
  f.setAuth(true);
  assert.equal((await f.routes.owner(withdraw())).status,200);
  assert.equal(f.exactStored().review_state,"WITHDRAWN");
  f.setWitness(witness1);
  assert.equal(await (await f.routes.publicRead(fixtureRead())).json(),null);

  const unbound=fixture({binding:false});
  assert.equal((await (await preview(unbound)).json()).current,false);
  assert.equal(await (await unbound.off.publicRead(fixtureRead())).json(),null);
  assert.equal((await unbound.off.owner(command(originalStaffFingerprint))).status,503);
  assert.equal(unbound.writes(),0);
});

test("empty directions cannot borrow the other side's confirmed turns", async () => {
  const { buildExactPublishedTurnContext } = await import("../../lib/confirmed-turn-public-context.mjs");
  const forward = "=== ทิศทางขาไป: จุด A → จุด B ===";
  const reverse = "=== ทิศทางขากลับ: จุด B → จุด A ===";
  const row = {
    id: key.routeId, direction_mode: "TWO_WAY", geometry_revision: 1,
    explicit_line: [[101.25, 6.85], [101.26, 6.86]],
  };
  for (const [direction, instruction, maneuver, description] of [
    ["FORWARD", "เลี้ยวซ้าย", "LEFT", [forward, "1. เลี้ยวซ้าย", reverse]],
    ["REVERSE", "กลับรถ", "U_TURN", [forward, reverse, "1. กลับรถ"]],
  ]) {
    const candidate = { ...row, description: description.join("\n") };
    const otherDirection = direction === "FORWARD" ? "REVERSE" : "FORWARD";
    const present = await buildExactPublishedTurnContext(candidate, { routeId: key.routeId, direction });
    assert.deepEqual(
      present?.guidance.map(({ number, instruction, maneuver }) => [number, instruction, maneuver]),
      [[1, instruction, maneuver]],
    );
    assert.equal(await buildExactPublishedTurnContext(candidate, { routeId: key.routeId, direction: otherDirection }), null);
  }
});
