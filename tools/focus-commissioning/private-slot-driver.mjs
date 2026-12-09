// Run only against the disposable loopback PostgreSQL from qa-hosted-focus.
import assert from "node:assert/strict";
import postgres from "npm:postgres@3.4.7";
import { createFocusConnection } from "../../supabase/functions/_shared/hosted-focus-connection.ts";
import { createPrivateFocusPostgres } from "../../supabase/functions/_shared/direct-focus-postgres.mjs";
import { privateFocusCheckpoint } from "../../supabase/functions/_shared/private-focus-checkpoint.mjs";

const port=Number(Deno.env.get("FOCUS_FIXTURE_PORT"));
assert.ok(Number.isInteger(port) && port>1024 && port<=65535);
const env="HDMS_FOCUS_PRIVATE_WRITER_DATABASE_URL";
Deno.env.set(env,`postgres://hdms_focus_private_runtime:fixture_writer@localhost:${port}/postgres`);
const newDb=()=>createFocusConnection("hdms_focus_private_runtime",env);
const newStore=()=>createPrivateFocusPostgres({db:newDb()});
const readMode={isolation:"REPEATABLE READ",readOnly:true};
const phase=Deno.env.get("FOCUS_FIXTURE_PHASE");
if(phase==="nologin"||phase==="untrusted"){
  await assert.rejects(newDb().transaction(readMode,tx=>tx.query("select 1",[])),
    phase==="nologin"?{code:"28000"}:/certificate|issuer|self.signed|certification/i);
  console.log(`Private Focus driver denied unqualified transport: ${phase}`);
  Deno.exit(0);
}
assert.equal(phase,"qualified");
const store=newStore();
const legacy=postgres(`postgres://postgres:fixture_admin@localhost:${port}/postgres`,{max:1,ssl:"verify-full"});
const owner={userId:"10203040-1213-4234-b999-123456789012"};
const routeId="fixture-b";
const run=(direction,change,actor=owner,port=store,id=routeId)=>privateFocusCheckpoint({owner:actor,scope:{routeId:id,direction},change,store:port});
const patch=(state,coordinate=[101.001,6])=>({number:1,coordinate,slotVersion:state.slotVersion,contextFingerprint:state.contextFingerprint});
try{
  const db=newDb();
  const [access]=Array.from((await db.transaction(readMode,tx=>tx.query(`
    select current_user::text as role,
      ssl,
      has_function_privilege(current_user,'hdms_focus_operator.has_scope(uuid,text,text)','EXECUTE') as lookup,
      has_table_privilege(current_user,'hdms_focus_operator.owner_scope','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as change_scope,
      has_table_privilege(current_user,'hdms_focus_operator.slot','SELECT') and
        has_table_privilege(current_user,'hdms_focus_operator.slot','INSERT') and
        has_table_privilege(current_user,'hdms_focus_operator.slot','UPDATE') as save_private,
      has_table_privilege(current_user,'hdms_focus_operator.slot','DELETE,TRUNCATE') as remove_private,
      has_any_column_privilege(current_user,'public.doh_detour_routes','SELECT,INSERT,UPDATE,REFERENCES') or
        has_table_privilege(current_user,'public.doh_detour_routes','DELETE,TRUNCATE,TRIGGER') as canonical_direct,
      has_function_privilege('anon','hdms_focus_operator.read_eligible_route(uuid,text,text)','EXECUTE') as anon_exec,
      has_function_privilege('service_role','hdms_focus_operator.read_eligible_route(uuid,text,text)','EXECUTE') as service_exec,
      has_schema_privilege(current_user,'hdms_focus_private','USAGE') as pilot_schema_usage,
      has_table_privilege(current_user, (select c.oid from pg_catalog.pg_class c
        join pg_catalog.pg_namespace n on n.oid=c.relnamespace
        where n.nspname='hdms_focus_private' and c.relname='slot'),
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as pilot_slot_access,
      to_regnamespace('hdms_focus_direct') is not null as legacy_focus_schema
    from pg_catalog.pg_stat_ssl where pid=pg_backend_pid()`,[]))).rows);
  assert.deepEqual(access,{role:"hdms_focus_private_runtime",ssl:true,lookup:true,change_scope:false,save_private:true,
    remove_private:false,canonical_direct:false,anon_exec:false,service_exec:false,pilot_schema_usage:false,pilot_slot_access:false,legacy_focus_schema:false});
  const [denied]=Array.from((await db.transaction(readMode,tx=>tx.query(`
    select (select count(*) from hdms_focus_operator.read_eligible_route($1::uuid,$2,'REVERSE'))::int as wrong_direction,
           (select count(*) from hdms_focus_operator.read_eligible_route($1::uuid,'fixture-a','FORWARD'))::int as wrong_route
    `,["10203040-1213-4234-b999-123456789014",routeId]))).rows);
  assert.deepEqual(denied,{wrong_direction:0,wrong_route:0});
  const pilotScope={routeId:"D-aa337c1d-536d-47ba-867a-292151263d2e",direction:"FORWARD"};
  assert.equal((await privateFocusCheckpoint({owner,scope:pilotScope,store})).status,"denied");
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
    {
      const scope={routeId,direction:"FORWARD"};
      assert.equal(await tx.authorizeOwnerScope(owner,scope),true);
      return (await tx.readEligibleRoute(scope))?.geometry_revision;
    }),1);
  const reopenedStore=newStore();
  const reopened=await run("FORWARD",undefined,owner,reopenedStore);
  assert.deepEqual(reopened.turns[0].coordinate,[101.001,6]);
  const [pilot]=await legacy`select direction, slot_version::int as version,saved from hdms_focus_private.slot`;
  assert.deepEqual({...pilot},{direction:"FORWARD",version:1,saved:{fixture:"invite-pilot-unchanged"}});
  const reverseBefore=await run("REVERSE",undefined,owner,reopenedStore);
  assert.deepEqual(await run("FORWARD",patch(reopened,[101.0012,6])),{status:"saved",slotVersion:2});
  assert.deepEqual(await run("REVERSE"),reverseBefore);
  const otherRoute="fixture-second";
  const readOther=(direction,change,port=store)=>run(direction,change,owner,port,otherRoute);
  const [otherAb,otherBa]=await Promise.all([readOther("FORWARD"),readOther("REVERSE")]);
  assert.equal(await readOther("FORWARD",patch(ab)).then(r=>r.status),"conflict");
  assert.equal((await readOther("FORWARD",patch(otherAb))).status,"saved");
  assert.equal((await readOther("REVERSE",patch(otherBa))).status,"saved");
  const otherReopened=await readOther("REVERSE",undefined,newStore());
  assert.equal(otherReopened.slotVersion,1);
  assert.deepEqual(otherReopened.turns[0].coordinate,[101.001,6]);
  assert.equal((await run("FORWARD")).slotVersion,2);
  assert.deepEqual(await run("REVERSE"),reverseBefore);
  const beforeGeometry=await legacy`select geometry_revision,coordinates_json,reverse_coordinates_json
    from public.doh_detour_routes where id=${routeId}`;
  assert.equal(String(beforeGeometry[0].geometry_revision),"1");
  assert.deepEqual(beforeGeometry[0].coordinates_json,[[101,6],[101.001,6],[101.002,6]]);
  assert.deepEqual(beforeGeometry[0].reverse_coordinates_json,[[101.002,6],[101.001,6],[101,6]]);
  const [boundary]=await legacy`select to_regnamespace('hdms_focus_direct') is null as no_publication_schema,
    not exists(select from pg_trigger where tgname in ('hdms_focus_graph_row','hdms_focus_graph_truncate')) as no_graph_triggers`;
  assert.deepEqual(boundary,{no_publication_schema:true,no_graph_triggers:true});
  const current=await run("FORWARD");
  let legacyCompleted=false;
  const concurrent=createPrivateFocusPostgres({db:{transaction(mode,work){
    return db.transaction(mode,async tx=>{
      const answer=await work(tx);
      if(answer.status==="saved"){
        assert.equal(mode.isolation,"SERIALIZABLE");
        await legacy.begin(async l=>{
          await l`set local lock_timeout='750ms'`;
          await l`set local statement_timeout='2000ms'`;
          assert.equal((await l`update public.doh_detour_routes set geometry_revision=geometry_revision+1
            where id=${routeId} returning geometry_revision`).count,1);
        });
        legacyCompleted=true;
      }
      return answer;
    });
  }}});
  assert.deepEqual(await run("FORWARD",patch(current,[101.0014,6]),owner,concurrent),{status:"saved",slotVersion:3});
  assert.equal(legacyCompleted,true);
  const changed=await run("FORWARD");
  assert.equal(changed.stale,true);
  assert.deepEqual(changed.turns,[]);
  assert.equal((await run("FORWARD",patch(changed))).status,"conflict");
  await legacy`update public.doh_detour_routes set geometry_revision=9007199254740992 where id=${routeId}`;
  assert.equal((await run("FORWARD")).status,"unavailable","overflow must not yield a valid key");
  console.log("Private commissioning: TLS, role matrix, exact scope, no graph triggers, concurrent legacy update and checkpoint reopen PASS");
}finally{
  await legacy.end();
}

