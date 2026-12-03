import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { BUCKET,makeDraftHandler } from "../../supabase/functions/hdms-split-detour-drafts/handler.ts";
import { makeOwnerGuard } from "../../supabase/functions/_shared/verified-owner.mts";
const key="Z".repeat(43);
const op=n=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const png="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8Z6RYAAAAASUVORK5CYII=";
const photo={mimeType:"image/png",dataBase64:png};
const sqls=["20261202142500_private_split_detour_tables.sql","20261202142600_private_split_detour_rpc.sql","20261202143100_private_split_detour_draft_storage.sql"];
const values=(p)=>[p.p_action,p.p_id??null,p.p_expected??null,p.p_operation??null,p.p_fingerprint??null,
  p.p_payload===undefined?null:JSON.stringify(p.p_payload),p.p_direction??null,p.p_limit??25];

test("production Edge boundary + local PostgreSQL RPC + intercepted Storage covers four photos, retries and failures",async()=>{
  const {PGlite}=await import(process.env.PGLITE_MODULE||"@electric-sql/pglite");
  const db=new PGlite();
  let created=0, uploaded=0, signed=0, failEnd=false, failSign=false, timeOutAfterCommit=false;
  const objects=new Map();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table public.doh_flood_events(id text primary key);
      create schema storage;
      create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects(bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant usage on schema storage to anon, authenticated;
      grant select,insert on storage.objects to anon, authenticated;
      create policy fixture_open on storage.objects for all to anon,authenticated using (true) with check (true);
      insert into storage.objects values ('unrelated','untouched-existing'),('${BUCKET}','private-fixture');`);
    for(const file of sqls) await db.exec(await readFile(new URL("../../supabase/migrations/"+file,import.meta.url),"utf8"));
    await db.exec(await readFile(new URL("../../supabase/migrations/"+sqls[2],import.meta.url),"utf8"));
    for(const role of ["anon","authenticated"]){
      await db.exec("set role "+role);
      assert.deepEqual((await db.query("select name from storage.objects")).rows,[{name:"untouched-existing"}]);
      await assert.rejects(db.query("insert into storage.objects values ($1,'denied')",[BUCKET]),/row-level security/);
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    const handler=makeDraftHandler(key,()=>{
      created++;
      return {
        rpc: async (p)=>{
          const value=(await db.query("select public.doh_staff_split_detour_draft($1,$2,$3,$4,$5,$6,$7,$8) data",values(p))).rows[0].data;
          if (timeOutAfterCommit && p.p_action==="saveDraftDirection" && value.applied) {
            timeOutAfterCommit=false;throw Error("fixture reply lost after commit");
          }
          return value;
        },
        photos:{
          upload:async(path,bytes,mime)=>{
            uploaded++;
            assert.ok(bytes.length>10);assert.equal(mime,"image/png");
            if (failEnd && path.endsWith("/end")) throw Error("fixture second slot upload failed");
            assert.equal(objects.has(path),false); objects.set(path,bytes);
          },
          sign:async(path,seconds)=>{
            if(failSign) throw Error("sign unavailable");
            assert.ok(objects.has(path)); assert.equal(seconds,300); signed++;
            return "https://staging-fixture.invalid/photo/"+encodeURIComponent(path)+"?signature=fixture";
          },
          remove:async(paths)=>{for(const path of paths) objects.delete(path);},
        },
      };
    });
    const call=(body,headers={})=>handler(new Request("https://fixture.invalid/edge",{method:"POST",
      headers:{"x-hdms-staff-code":key,...headers},body:JSON.stringify(body)}));
    const create={action:"createDraft",operationId:op(1),shared:{name:"ทางเลี่ยงทดสอบ",mode:"TWO_WAY"}};
    assert.equal((await call(create,{"x-hdms-staff-code":"A".repeat(43)})).status,401);
    assert.equal((await call(create,{origin:"https://public.invalid"})).status,401);
    assert.equal(created,0);
    const createResponse=await call(create);
    assert.equal(createResponse.headers.get("access-control-allow-origin"),null);
    const {detourId}=await createResponse.json();
    assert.equal((await (await call(create)).json()).detourId,detourId);
    const save=(dir,rev,n,side,a,b)=>({action:"saveDraftDirection",detourId,direction:dir,expectedRevision:rev,operationId:op(n),
      details:{roadSide:side,start:{coord:a,newPhoto:photo,caption:"ต้นทาง "+dir},end:{coord:b,newPhoto:photo},line:[a,b]}});
    const ab=save("ab",1,2,"left",[101.1,6.8],[101.2,6.9]);
    const ba=save("ba",2,3,"right",[101.21,6.91],[101.11,6.81]);
    assert.equal((await call(ab)).status,200);
    assert.equal((await call({...ba,expectedRevision:1})).status,409);
    assert.equal(uploaded,2);
    failEnd=true;
    assert.equal((await call(ba)).status,502);
    assert.equal(objects.size,2);
    failEnd=false;timeOutAfterCommit=true;
    assert.deepEqual(await (await call(ba)).json(),{error:"save_status_unknown_reopen"});
    assert.equal(objects.size,4,"potentially committed photos must not be deleted");
    const beforeRetry=uploaded;
    const again=await (await call(ba)).json();
    assert.equal(again.revision,3);
    assert.equal(uploaded,beforeRetry,"exact replay must not restage");
    assert.equal((await call({...ba,details:{...ba.details,routeNote:"changed"}})).status,409);
    const reopened=await(await call({action:"readDraft",detourId})).json();
    assert.equal(reopened.details.ab.start.caption,"ต้นทาง ab");
    assert.equal(reopened.details.ba.start.caption,"ต้นทาง ba");
    const endpoints=[reopened.details.ab.start,reopened.details.ab.end,reopened.details.ba.start,reopened.details.ba.end];
    assert.equal(new Set(endpoints.map(p=>p.url)).size,4);
    assert.ok(endpoints.every(p=>p.photoPath===undefined));
    assert.ok(signed>=4);
    const keep={...ab,operationId:op(4),expectedRevision:3,details:{...ab.details,
      start:{coord:ab.details.start.coord,keepPhoto:true},end:{coord:ab.details.end.coord,keepPhoto:true}}};
    failSign=true;
    assert.deepEqual(await (await call(keep)).json(),{error:"saved_reopen"});
    failSign=false;
    const latest=await(await call(keep)).json();
    assert.equal(latest.revision,4);
    assert.equal(objects.size,4);
    assert.deepEqual(latest.details.ba,reopened.details.ba);
  } finally {await db.close();}
});


test("split owner browser mode gates RPC and private media before the backend", async () => {
  const origin = "https://owner-tool.example.test";
  const owner = op(71);
  const other = op(72);
  let created = 0, rpc = 0, media = 0, verified = 0;
  const backend = () => {
    created++;
    const blocked = async () => { media++; throw new Error("unexpected media call"); };
    return { rpc: async () => { rpc++; return { drafts: [] }; }, photos: { upload: blocked, sign: blocked, remove: blocked } };
  };
  const config = { enabled: "1", origin, verify: makeOwnerGuard({ enabled: "1", ownerUid: owner }, async token => {
    verified++;
    if (token === "fixture.owner.first" || token === "fixture.owner.second") return { data: { user: { id: owner, is_anonymous: false } }, error: null };
    if (token === "fixture.other.valid") return { data: { user: { id: other, is_anonymous: false } }, error: null };
    if (token === "fixture.anon.valid") return { data: { user: { id: owner, is_anonymous: true } }, error: null };
    return { data: null, error: new Error("invalid token") };
  }) };
  const active = makeDraftHandler(key, backend, config);
  const post = (headers, action = { action: "listDrafts", limit: 1 }) =>
    new Request("https://project.example.test/functions/v1/hdms-split-detour-drafts", { method: "POST", headers, body: JSON.stringify(action) });
  const preflight = await active(new Request("https://project.example.test/edge", { method: "OPTIONS", headers: {
    origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,apikey,content-type",
  } }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  assert.equal(preflight.headers.get("cache-control"), "private, no-store");
  assert.deepEqual([created, rpc, media, verified], [0, 0, 0, 0]);
  for (const requestHeaders of [
    { origin }, { origin, authorization: "not a token" },
    { origin, authorization: "Bearer fixture.fake.signature", "x-owner-uid": owner },
    { origin, authorization: "Bearer fixture.other.valid" },
    { origin, authorization: "Bearer fixture.anon.valid" },
    { origin: "https://other.example.test", authorization: "Bearer fixture.owner.first" },
    { authorization: "Bearer fixture.owner.first" },
    { origin, "x-hdms-staff-code": key, authorization: "Bearer fixture.owner.first" },
    { "x-hdms-staff-code": key },
  ]) {
    for (const action of [{ action: "listDrafts", limit: 1 }, { action: "saveDraftDirection" }, { action: "getDraft", detourId: "D2-" + op(73) }]) {
      const response = await active(post(requestHeaders, action));
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("access-control-allow-origin"), requestHeaders.origin === origin ? origin : null);
    }
  }
  assert.deepEqual([created, rpc, media], [0, 0, 0]);
  for (const token of ["fixture.owner.first", "fixture.owner.second"]) {
    const response = await active(post({ origin, authorization: "Bearer " + token, apikey: "fixture-publishable" }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { drafts: [] });
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  assert.deepEqual([created, rpc, media], [2, 2, 0]);
  for (const handler of [
    makeDraftHandler(key, backend, { ...config, enabled: "0" }),
    makeDraftHandler(key, backend, { ...config, origin: origin + "/path" }),
    makeDraftHandler(key, backend, { ...config, verify: async () => { throw new Error("down"); } }),
  ]) assert.equal((await handler(post({ origin, authorization: "Bearer fixture.owner.first" }))).status, 401);
  assert.deepEqual([created, rpc, media], [2, 2, 0]);
});
