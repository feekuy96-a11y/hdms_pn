// Run only against the disposable loopback PostgreSQL from qa-hosted-focus.
import assert from "node:assert/strict";
import postgres from "npm:postgres@3.4.7";
import { createFocusConnection } from "../../supabase/functions/_shared/hosted-focus-connection.ts";
import { createPrivateFocusPostgres } from "../../supabase/functions/_shared/direct-focus-postgres.mjs";
import { privateFocusCheckpoint } from "../../supabase/functions/_shared/private-focus-checkpoint.mjs";

const port=Number(Deno.env.get("FOCUS_FIXTURE_PORT"));
assert.ok(Number.isInteger(port) && port>1024 && port<=65535);
const env="HDMS_FOCUS_WRITER_DATABASE_URL";
Deno.env.set(env,`postgres://hdms_focus_runtime:fixture_writer@localhost:${port}/postgres`);
const newStore=()=>createPrivateFocusPostgres({db:createFocusConnection("hdms_focus_runtime",env)});
const store=newStore();
const legacy=postgres(`postgres://postgres:fixture_admin@localhost:${port}/postgres`,{max:1,ssl:"verify-full"});
const owner={userId:"10203040-1213-4234-b999-123456789012"};
const routeId="fixture-b";
const run=(direction,change,actor=owner,port=store)=>privateFocusCheckpoint({owner:actor,scope:{routeId,direction},change,store:port});
const patch=(state,coordinate=[101.001,6])=>({number:1,coordinate,slotVersion:state.slotVersion,contextFingerprint:state.contextFingerprint});
try{
  const [ab,ba]=await Promise.all([run("FORWARD"),run("REVERSE")]);
  assert.equal(ab.status,"ready");
  assert.equal(ba.status,"ready");
  assert.equal(ab.steps[0].maneuver,"LEFT");
  assert.equal(ba.steps[0].maneuver,"U_TURN");
  assert.equal((await run("FORWARD",patch(ab),{userId:"10203040-1213-4234-b999-123456789013"})).status,"denied");
  assert.deepEqual(await run("FORWARD",patch(ab)),{status:"saved",slotVersion:1});
  assert.deepEqual(await run("REVERSE",patch(ba)),{status:"saved",slotVersion:1});
  assert.equal((await run("FORWARD",patch(ab))).status,"conflict");
  assert.equal(await store.transaction({isolation:"REPEATABLE READ",readOnly:true},async tx=>
    (await tx.readEligibleRoute({routeId,direction:"FORWARD"}))?.geometry_revision),1);
  const reopenedStore=newStore();
  const reopened=await run("FORWARD",undefined,owner,reopenedStore);
  assert.deepEqual(reopened.turns[0].coordinate,[101.001,6]);
  const reverseBefore=await run("REVERSE",undefined,owner,reopenedStore);
  assert.deepEqual(await run("FORWARD",patch(reopened,[101.0012,6])),{status:"saved",slotVersion:2});
  assert.deepEqual(await run("REVERSE"),reverseBefore);
  const beforeGeometry=await legacy`select geometry_revision,coordinates_json,reverse_coordinates_json
    from public.doh_detour_routes where id=${routeId}`;
  assert.equal(String(beforeGeometry[0].geometry_revision),"1");
  assert.deepEqual(beforeGeometry[0].coordinates_json,[[101,6],[101.001,6],[101.002,6]]);
  assert.deepEqual(beforeGeometry[0].reverse_coordinates_json,[[101.002,6],[101.001,6],[101,6]]);
  const [{publication}]=await legacy`select (select count(*) from hdms_focus_direct.slot where route_id=${routeId})
    +(select count(*) from hdms_focus_direct.receipt where route_id=${routeId}) as publication`;
  assert.equal(Number(publication),0);
  await legacy`update public.doh_detour_routes set geometry_revision=geometry_revision+1 where id=${routeId}`;
  const changed=await run("FORWARD");
  assert.equal(changed.stale,true);
  assert.deepEqual(changed.turns,[]);
  assert.equal((await run("FORWARD",patch(changed))).status,"conflict");
  await legacy`update public.doh_detour_routes set geometry_revision=9007199254740992 where id=${routeId}`;
  assert.equal((await run("FORWARD")).status,"unavailable","overflow must not yield a valid key");
  console.log("Private save/reopen, stale direction, unsafe bigint and no publication: PASS");
}finally{
  await legacy.end();
}

