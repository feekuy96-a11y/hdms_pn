import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
const tableMigration = new URL("../../supabase/migrations/20261202142500_private_split_detour_tables.sql", import.meta.url);
const rpcMigration = new URL("../../supabase/migrations/20261202142600_private_split_detour_rpc.sql", import.meta.url);

test("SQL aggregate: new draft, four independent endpoint photos, ACL, CAS, idempotency and rollback",async () => {
  const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.doh_flood_events(id text primary key);
      insert into public.doh_flood_events values ('EV-synthetic');
      create table public.doh_detour_routes(id text primary key, value text);
      insert into public.doh_detour_routes values ('D-old-synthetic','untouched');
      grant select on public.doh_detour_routes to anon;
    `);
    const tables = await readFile(tableMigration,"utf8");
    const methods = await readFile(rpcMigration,"utf8");
    await db.exec(tables);
    await db.exec(tables);
    const inert = (await db.query(`
      select count(*)::int as n, bool_and(relrowsecurity) as rls
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'hdms_private' and c.relkind = 'r'
    `)).rows[0];
    assert.deepEqual(inert,{n:3,rls:true});
    assert.equal((await db.query("select count(*)::int as n from pg_proc where proname like 'doh_staff_split_detour_draft%'")).rows[0].n,0);
    for (const role of ["anon","authenticated","service_role"]) {
      await db.exec("set role "+role);
      await assert.rejects(db.query("select * from hdms_private.split_detour_drafts"),/permission denied/);
      await assert.rejects(db.query("insert into hdms_private.split_detour_drafts(name,mode) values ('synthetic','TWO_WAY')"),/permission denied/);
      await db.exec("reset role");
    }
    await db.exec(methods);
    await db.exec(methods);
    const op = n => `00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
    const hash = n => n.toString(16).padStart(64,"0");
    const rpc = async (action, { id,rev,n,payload,direction,limit,fingerprint } = {}) => (await db.query(
      "select public.doh_staff_split_detour_draft($1,$2,$3,$4,$5,$6,$7,$8) data",
      [action,id??null,rev??null,n===undefined?null:op(n),fingerprint??(n===undefined?null:hash(n)),
        payload===undefined?null:JSON.stringify(payload),direction??null,limit??25])).rows[0].data;
    const shared = { name:"ทางเลี่ยงสมมุติ", eventId:"EV-synthetic", mode:"TWO_WAY" };
    const brokenLink = { ...shared,eventId:"EV-absent" };
    await db.exec("set role service_role");
    assert.equal((await rpc("createDraft",{n:9,payload:brokenLink})).error,"event_not_found");
    const created = await rpc("createDraft",{n:1,payload:shared});
    const id = created.snapshot.detourId;
    assert.match(id,/^D2-[0-9a-f-]{36}$/);
    assert.deepEqual(created.snapshot,{detourId:id,revision:1,shared:{...shared,status:"DRAFT"},details:{}});
    assert.deepEqual(await rpc("createDraft",{n:1,payload:shared}),{applied:false,snapshot:created.snapshot});
    assert.equal((await rpc("createDraft",{n:1,fingerprint:hash(10),payload:{...shared,name:"Other"}})).error,"operation_reused");
    const direction = (key,roadSide,start,end,stage) => ({
      roadSide,start:{coord:start,caption:"ต้นทาง "+key,photoPath:`${id}/${op(stage)}/${key}/start`},
      end:{coord:end,caption:"ปลายทาง "+key,photoPath:`${id}/${op(stage)}/${key}/end`},
      line:[start,end],guidance:"แยกทิศ "+key,
    });
    const ab=direction("ab","left",[101.12,6.78],[101.16,6.81],11);
    const ba=direction("ba","right",[101.161,6.811],[101.121,6.781],12);
    const save = (direction,payload,rev,n) => rpc("saveDraftDirection",{id,direction,payload,rev,n});
    assert.equal((await save("ba",ba,1,2)).snapshot.revision,2);
    assert.equal((await save("ab",ab,1,3)).error,"conflict");
    assert.equal((await save("ab",{...ab,roadSide:"right"},2,3)).error,"duplicate_road_side");
    assert.equal((await save("ab",{...ab,start:{...ab.start,photoPath:ba.start.photoPath}},2,3)).error,"invalid");
    assert.equal((await save("ab",ab,2,3)).snapshot.revision,3);
    const reopen = await rpc("readDraft",{id});
    assert.deepEqual(reopen.details,{ab,ba});
    assert.equal(new Set(Object.values(reopen.details).flatMap(x=>[x.start.photoPath,x.end.photoPath])).size,4);
    assert.equal((await save("ba",ba,1,2)).applied,false);
    assert.equal((await rpc("updateDraftShared",{id,rev:3,n:4,payload:{...shared,mode:"FORWARD_ONLY"}})).error,"direction_exists");
    assert.equal((await rpc("updateDraftShared",{id,rev:3,n:4,payload:{name:"ชื่อใหม่",mode:"TWO_WAY"}})).snapshot.revision,4);
    assert.deepEqual((await rpc("readDraft",{id})).details,{ab,ba});
    const second = await rpc("createDraft",{n:5,payload:{name:"ขาเดียว",mode:"REVERSE_ONLY"}});
    assert.equal((await rpc("saveDraftDirection",{id:second.snapshot.detourId,direction:"ab",payload:ab,rev:1,n:6})).error,"direction_not_allowed");
    const page = await rpc("listDrafts",{limit:1});
    assert.equal(page.items.length,1);
    assert.ok(page.cursor);
    const last = await rpc("listDrafts",{limit:1,id:page.cursor});
    assert.equal(last.items.length,1);
    assert.notEqual(last.items[0].detourId,page.items[0].detourId);
    assert.equal(last.items[0].details,undefined);
    assert.equal(last.cursor,undefined);
    await db.exec(`reset role;
      create function hdms_private.fixture_fault() returns trigger language plpgsql as $$
        begin raise exception 'fixture forced operation log error'; end $$;
      create trigger fixture_fault before insert on hdms_private.split_detour_operations
        for each row execute function hdms_private.fixture_fault();
      set role service_role;`);
    await assert.rejects(save("ab",{...ab,guidance:"never persisted"},4,7),/fixture forced/);
    const afterFault = await rpc("readDraft",{id});
    assert.equal(afterFault.revision,4);
    assert.deepEqual(afterFault.details,{ab,ba});
    assert.equal((await rpc("probe",{id,n:7})).pending,true);
    for (const role of ["anon","authenticated"]) {
      await db.exec("reset role; set role "+role);
      await assert.rejects(rpc("readDraft",{id}),/permission denied/);
      await assert.rejects(db.query("select * from hdms_private.split_detour_drafts"),/permission denied/);
    }
    await db.exec("reset role; set role anon");
    assert.deepEqual((await db.query("select * from public.doh_detour_routes")).rows,[{id:"D-old-synthetic",value:"untouched"}]);
  } finally { await db.close(); }
});
