import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
const migration = new URL("../../supabase/migrations/20261202000100_private_split_detour_details.sql", import.meta.url);

test("actual Postgres: CAS roundtrip, exact direction, private grants and legacy parent isolation", async () => {
  const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema storage;
      create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects(bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant usage on schema storage to anon;
      grant select, insert on storage.objects to anon;
      create policy baseline_open on storage.objects for all to anon using (true) with check (true);
      create table public.doh_detour_routes(
        id varchar(50) primary key, created_at timestamptz not null,
        deleted_at timestamptz, direction_mode text, detour_meta jsonb);
      insert into public.doh_detour_routes values
        ('D-fixture','2026-01-01',null,'TWO_WAY','{"carriageway_type":"ASYMMETRIC_DETOUR","legacy":"untouched"}'),
        ('D-oneway','2026-01-01',null,'REVERSE_ONLY','{"carriageway_type":"ASYMMETRIC_DETOUR"}'),
        ('D-shared','2026-01-01',null,'TWO_WAY','{"carriageway_type":"SINGLE_CENTERLINE"}');
    `);
    const sql = await readFile(migration, "utf8");
    await db.exec(sql);
    await db.exec(sql); // idempotent on an identical schema.
    const query = async (s, args) => (await db.query(s, args)).rows[0]?.data;
    const read = (id) => query("select public.doh_staff_split_detour_details($1) data", [id]);
    const write = (id, dir, rev, details, generation) =>
      query("select public.doh_staff_split_detour_details($1,$2,$3,$4,$5) data", [id,dir,rev,JSON.stringify(details),generation]);
    const generation = (await read("D-fixture")).generation;
    const make = (dir, coords) => ({
      start: { coord: coords[0], photoPath: "D-fixture/operation-" + dir + "/" + dir + "/start", caption: "ต้นทาง " + dir },
      end: { coord: coords[1], photoPath: "D-fixture/operation-" + dir + "/" + dir + "/end", caption: "ปลายทาง " + dir },
      line: coords, roadSide: dir === "ab" ? "left" : "right",
    });
    const ab = make("ab", [[101.1,6.8],[101.2,6.9]]), ba = make("ba", [[101.21,6.91],[101.11,6.81]]);
    await db.exec("set role service_role");
    assert.deepEqual((await read("D-fixture")).details, {});
    assert.equal((await write("D-fixture","ab",0,ab,generation)).revision, 1);
    assert.equal((await write("D-fixture","ba",0,ba,generation)).error, "conflict");
    assert.equal((await write("D-fixture","ba",1,{ ...ba, roadSide:"left" },generation)).error, "duplicate_road_side");
    assert.equal((await read("D-fixture")).revision, 1);
    assert.equal((await write("D-fixture","ba",1,ba,generation)).revision, 2);
    const reopened = await read("D-fixture");
    assert.deepEqual(reopened.details, { ab, ba });
    assert.equal(new Set(Object.values(reopened.details).flatMap(d => [d.start.photoPath,d.end.photoPath])).size, 4);
    assert.equal((await read("D-shared")).error, "unsupported_parent");
    const oneWay = await read("D-oneway");
    assert.equal((await write("D-oneway","ab",0,ab,oneWay.generation)).error, "direction_not_allowed");
    assert.equal((await write("D-oneway","ba",0,ba,oneWay.generation)).revision, 1);
    assert.deepEqual(Object.keys((await read("D-oneway")).details), ["ba"]);
    await db.exec("reset role");
    assert.equal(await query("select detour_meta->>'legacy' data from public.doh_detour_routes where id='D-fixture'"), "untouched");
    await db.exec("set role anon");
    await assert.rejects(read("D-fixture"), /permission denied/);
    await assert.rejects(db.query("select * from hdms_private.split_detour_details"), /permission denied/);
    await assert.rejects(db.query("insert into storage.objects values ('hdms-split-detour-private','probe')"), /row-level security/);
    await db.exec("reset role; set role authenticated");
    await assert.rejects(read("D-fixture"), /permission denied/);
    await db.exec("reset role; update public.doh_detour_routes set deleted_at=now() where id='D-fixture'");
    assert.equal((await read("D-fixture")).error, "not_found");
    await db.exec(`delete from public.doh_detour_routes where id='D-fixture';
      insert into public.doh_detour_routes values ('D-fixture','2026-01-02',null,'TWO_WAY','{"carriageway_type":"ASYMMETRIC_DETOUR"}')`);
    assert.deepEqual((await read("D-fixture")).details, {});
    assert.equal((await write("D-fixture","ab",0,ab,generation)).error, "conflict");
  } finally { await db.close(); }
});
