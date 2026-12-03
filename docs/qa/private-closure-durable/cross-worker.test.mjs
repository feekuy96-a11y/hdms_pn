import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { pathToFileURL } from "node:url";
import pg from "pg";

const [socket, guardRoot, ui, flowPath, server, staging] = process.argv.slice(2);
if (!socket?.startsWith("/tmp/hdms-closure-e2e.") || !guardRoot || !ui || !flowPath || !server || !staging) throw Error("Disposable Unix socket and pinned source roots required");
const {Client,Pool}=pg;
const guard=await import(pathToFileURL(server));
const {createPrivateClosureStaffFlow}=await import(pathToFileURL(flowPath));
const {snapshotPrivateClosureDraft}=await import(pathToFileURL(ui));
const client=new Client({host:socket,port:55943,database:"postgres",user:process.env.USER});
await client.connect();
const pool=new Pool({host:socket,port:55943,database:"postgres",user:"qa_closure_insert",max:1});
const replicaPool=new Pool({host:socket,port:55943,database:"postgres",user:"qa_closure_insert",max:1});
try {
  await client.query(`
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE qa_closure_insert LOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
  AS $$ SELECT '{"is_anonymous":false,"app_metadata":{"role":"road_closure_editor"}}'::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT '33333333-3333-3333-3333-333333333333'::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon,authenticated;
CREATE TABLE public.doh_flood_events(id text PRIMARY KEY);
CREATE TABLE public.doh_flood_routes(id varchar(50) PRIMARY KEY,direction_meta jsonb,deleted_at timestamptz);
CREATE TABLE public.doh_detour_routes(id varchar(50) PRIMARY KEY,flood_id_ref text,updated_at timestamptz);
CREATE TABLE public.doh_event_segments(flood_id varchar(50) PRIMARY KEY,event_id text REFERENCES public.doh_flood_events(id),event_direction text,segment_position int);
CREATE TABLE public.doh_event_detour_links(event_id text REFERENCES public.doh_flood_events(id),detour_id varchar(50));
CREATE TABLE public.doh_event_detour_operations(event_id text REFERENCES public.doh_flood_events(id));
ALTER TABLE public.doh_flood_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.doh_flood_events TO authenticated;
  `);
  for (const name of ["old","private","public","guard-review"]) {
    await client.query(readFileSync(guardRoot+"/"+name+".sql.example","utf8"));
  }
  await client.query(`
INSERT INTO public.doh_flood_routes(id,direction_meta) VALUES ('F-QA1','{"eventId":"EV-QA1"}'),('F-QA2','{"eventId":"EV-QA2"}'),('F-QA3','{"eventId":"EV-QA3"}');
INSERT INTO public.doh_public_road_closure_notices(route_label,start_label,end_label,direction,notice,line,published_at,expires_at)
 VALUES ('QA preserved','กม.31+010','กม.31+020','BOTH','visible fixture','[[101.2,6.8],[101.3,6.9]]',now()-interval '1 hour',now()+interval '1 hour');
-- QA stand-in ONLY: proves the precise transport privilege requirement. Never grant in production from this test.
GRANT SELECT(id) ON public.doh_flood_events TO qa_closure_insert;
CREATE POLICY qa_parent_read ON public.doh_flood_events FOR SELECT TO qa_closure_insert USING (true);
GRANT SELECT(event_id),INSERT(event_id,payload) ON public.doh_road_closure_records TO qa_closure_insert;
CREATE POLICY qa_private_exist ON public.doh_road_closure_records FOR SELECT TO qa_closure_insert USING (true);
CREATE POLICY qa_private_insert ON public.doh_road_closure_records FOR INSERT TO qa_closure_insert WITH CHECK (true);
  `);
  await client.query(readFileSync(staging,"utf8"));
  const thisPid=(await pool.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  const replicaPid=(await replicaPool.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  assert.notEqual(thisPid,replicaPid);
  const noticeSQL="SELECT route_label,start_label,end_label,direction,notice,line,published_at,expires_at FROM public.doh_public_road_closure_notices ORDER BY published_at";
  async function asRole(role,readOnly,run){
    assert.ok(["authenticated","qa_closure_insert","anon"].includes(role));
    await client.query(readOnly ? "BEGIN READ ONLY" : "BEGIN");
    try {
      await client.query("SET LOCAL ROLE "+role);
      const result=await run(client);
      await client.query("COMMIT");
      return result;
    } catch (e) {await client.query("ROLLBACK");throw e;}
  }
  const before=(await asRole("anon",true,(db)=>db.query(noticeSQL))).rows;
  assert.equal(before.length,1);
  const ctx={};
  let statements=0;
  const publicRoleHandler=guard.createPrivateClosureImportHandler({
    verifyOwner:async(c)=>c===ctx?"synthetic-owner":null,
    transaction:async({readOnly},f)=>asRole("authenticated",readOnly,(db)=>f({query:(...args)=>{statements++;return db.query(...args);}})),
  });
  assert.equal((await publicRoleHandler({}, "lookup","EV-QA1")).status,"blocked");
  assert.equal(statements,0);
  assert.equal((await publicRoleHandler(ctx,"lookup","EV-QA1")).status,"missing");
  assert.equal(statements,2);
  const verifyOwner=async(c)=>c===ctx?"synthetic-owner":null;
  const cfg={enabled:true,durablePreparations:true,expectedRole:"qa_closure_insert",pool,verifyOwner};
  assert.deepEqual(await guard.bindDedicatedPrivateClosureImport()({}, "lookup","EV-QA1"),{status:"blocked"});
  const handler=guard.bindDedicatedPrivateClosureImport(cfg);
  await client.query("GRANT SELECT(payload) ON public.doh_road_closure_records TO qa_closure_insert");
  assert.equal((await handler(ctx,"lookup","EV-QA1")).status,"blocked");
  await client.query("REVOKE SELECT(payload) ON public.doh_road_closure_records FROM qa_closure_insert");
  const anotherProcess=guard.bindDedicatedPrivateClosureImport({...cfg,pool:replicaPool});
  const eventId="EV-QA1", fixture={
    version:1,eventId,route:"0043",section:"ช่วงทดสอบ",begins:"2026-12-03T09:00",reason:"ปิดทางทดสอบ",note:"",
    savedAt:"2026-12-03T02:00:00.000Z",detourIds:[],
    a:{position:[101.2,6.8],km:"31+010",area:"A",landmark:"A",photo:""},
    b:{position:[101.3,6.9],km:"31+020",area:"B",landmark:"B",photo:""},line:[[101.2,6.8],[101.25,6.85],[101.3,6.9]],
  };
  const draft=snapshotPrivateClosureDraft(fixture,eventId,true);
  assert.ok(draft);
  assert.equal(snapshotPrivateClosureDraft(fixture,null,true),null);
  const unloaded=await handler(ctx,"validate",{eventId,draftJson:draft});
  assert.equal(unloaded.status,"ready");
  const actorOther={};
  const third=guard.bindDedicatedPrivateClosureImport({...cfg,verifyOwner:async(c)=>c===actorOther?"different-owner":null});
  assert.equal((await third(actorOther,"commit",unloaded)).status,"expired");
  const clientFlow=createPrivateClosureStaffFlow({
    lookup:(id)=>handler(ctx,"lookup",id), validate:(x)=>handler(ctx,"validate",x),commit:(x)=>anotherProcess(ctx,"commit",x),
  });
  assert.equal((await clientFlow.lookup(eventId)).phase,"available");
  assert.equal((await clientFlow.validate(draft)).phase,"ready");
  assert.equal((await client.query("SELECT count(*)::int AS n FROM public.doh_road_closure_records")).rows[0].n,0);
  assert.equal((await clientFlow.commit("wrong-id",draft)).phase,"ready");
  assert.equal((await clientFlow.commit(eventId,draft+" ")).phase,"available");
  assert.equal((await clientFlow.validate(draft)).phase,"ready");
  assert.equal((await clientFlow.commit(eventId,draft)).phase,"inserted");
  const readPayload="SELECT payload,revision FROM public.doh_road_closure_records WHERE event_id=$1";
  const inserted=(await client.query(readPayload,[eventId])).rows[0];
  assert.deepEqual(inserted.payload,JSON.parse(draft)); assert.ok(inserted.revision);
  const replay0=await handler(ctx,"commit",unloaded);
  assert.equal(replay0.status,"exists");
  const row0=(await client.query("SELECT outcome,receipt,payload IS NULL AS cleared FROM hdms_private.closure_preparations WHERE outcome='inserted'")).rows[0];
  assert.equal(row0.cleared,true);
  assert.equal((await clientFlow.lookup(eventId)).phase,"exists");
  assert.equal((await clientFlow.validate(draft)).phase,"exists");
  assert.deepEqual((await client.query(readPayload,[eventId])).rows[0],inserted);
  await assert.rejects(asRole("qa_closure_insert",true,(db)=>db.query("SELECT payload FROM public.doh_road_closure_records")),e=>e.code==="42501");
  await assert.rejects(asRole("qa_closure_insert",false,(db)=>db.query("UPDATE public.doh_road_closure_records SET payload='{}'")),e=>e.code==="42501");
  assert.deepEqual((await asRole("anon",true,(db)=>db.query(noticeSQL))).rows,before);
  await assert.rejects(asRole("anon",true,(db)=>db.query("SELECT event_id FROM public.doh_road_closure_records")),e=>e.code==="42501");
  const draft2=snapshotPrivateClosureDraft({...fixture,eventId:"EV-QA2"},"EV-QA2",true);
  const aborted=await handler(ctx,"validate",{eventId:"EV-QA2",draftJson:draft2});
  assert.equal(aborted.status,"ready");
  assert.equal((await anotherProcess(ctx,"abort",aborted)).status,"aborted");
  assert.equal((await handler(ctx,"commit",aborted)).status,"aborted");
  assert.equal((await client.query(readPayload,["EV-QA2"])).rows.length,0);
  assert.deepEqual((await client.query("SELECT outcome,payload IS NULL AS cleared FROM hdms_private.closure_preparations WHERE event_id='EV-QA2'")).rows,[{outcome:"aborted",cleared:true}]);
  const invalidated=await handler(ctx,"validate",{eventId:"EV-QA2",draftJson:draft2});
  await client.query("UPDATE hdms_private.closure_preparations SET expires_at=statement_timestamp()-interval '1 sec' WHERE event_id='EV-QA2' AND outcome='pending'");
  assert.equal((await anotherProcess(ctx,"commit",invalidated)).status,"expired");
  assert.equal((await client.query(readPayload,["EV-QA2"])).rows.length,0);

  const draft3=snapshotPrivateClosureDraft({...fixture,eventId:"EV-QA3"},"EV-QA3",true);
  const rollback=await handler(ctx,"validate",{eventId:"EV-QA3",draftJson:draft3});
  await client.query("ALTER TABLE hdms_private.closure_preparations ADD CONSTRAINT qa_force_transaction_rollback CHECK (event_id<>'EV-QA3' OR outcome<>'inserted')");
  assert.equal((await anotherProcess(ctx,"commit",rollback)).status,"blocked");
  assert.equal((await client.query(readPayload,["EV-QA3"])).rows.length,0);
  assert.deepEqual((await client.query("SELECT outcome FROM hdms_private.closure_preparations WHERE event_id='EV-QA3'")).rows,[{outcome:"pending"}]);
  await client.query("ALTER TABLE hdms_private.closure_preparations DROP CONSTRAINT qa_force_transaction_rollback");
  const [a,b]=await Promise.all([anotherProcess(ctx,"commit",rollback),handler(ctx,"commit",rollback)]);
  assert.equal(a.status,"inserted");assert.deepEqual(a,b);assert.ok(a.receipt);
  assert.deepEqual(await anotherProcess(ctx,"commit",rollback),a);
  assert.equal((await client.query(readPayload,["EV-QA3"])).rows.length,1);
  assert.deepEqual((await asRole("anon",true,(db)=>db.query(noticeSQL))).rows,before);
  await assert.rejects(asRole("anon",true,(db)=>db.query("SELECT token_hash FROM hdms_private.closure_preparations")),e=>e.code==="42501");
  console.log("PASS cross-replica distinct DB sessions; prep A/commit B, same receipt replay, abort and DB expiry no write, post-insert rollback, no exposure or publication");
} finally { await Promise.all([client.end(),pool.end(),replicaPool.end()]); }
