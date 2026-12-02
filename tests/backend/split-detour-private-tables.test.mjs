import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("tables-only install is inert: RLS, no callable API, no existing-table change", async () => {
  const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.doh_detour_routes (id text primary key, example text);
      insert into public.doh_detour_routes values ('D-legacy-fixture','unchanged');
      grant select on public.doh_detour_routes to anon;
    `);
    const source = await readFile(new URL("../../supabase/migrations/20261202142500_private_split_detour_tables.sql",import.meta.url),"utf8");
    await db.exec(source);
    await db.exec(source);
    const relation = (await db.query(`
      select c.relname, c.relrowsecurity
      from pg_class c join pg_namespace ns on ns.oid=c.relnamespace
      where ns.nspname='hdms_private' and c.relkind='r' order by c.relname
    `)).rows;
    assert.deepEqual(relation, ["split_detour_directions","split_detour_drafts","split_detour_operations"]
      .map(relname=>({relname,relrowsecurity:true})));
    assert.equal((await db.query(`
      select count(*)::int as n
      from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace
      where ns.nspname = 'hdms_private' or p.proname = 'doh_staff_split_detour_draft'
    `)).rows[0].n,0);
    for (const role of ["anon","authenticated","service_role"]) {
      await db.exec("set role "+role);
      assert.equal((await db.query("select has_schema_privilege(current_user,'hdms_private','USAGE') as can_use")).rows[0].can_use,false);
      await assert.rejects(db.query("select * from hdms_private.split_detour_drafts"),/permission denied/);
      await assert.rejects(db.query("insert into hdms_private.split_detour_drafts(name,mode) values ('fixture','TWO_WAY')"),/permission denied/);
      await db.exec("reset role");
    }
    await db.exec("set role anon");
    assert.deepEqual((await db.query("select * from public.doh_detour_routes")).rows,[{id:"D-legacy-fixture",example:"unchanged"}]);
  } finally { await db.close(); }
});
