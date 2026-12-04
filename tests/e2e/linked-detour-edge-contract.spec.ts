import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { expect, test } from "@playwright/test";

const edgeSource = readFileSync("supabase/functions/hdms-api/index.ts", "utf8");
const edgeCode = ts.transpileModule(edgeSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const payload = {
  id: "D-808f2278-c99e-4269-af57-e5f33e0fa6bc", recordType: "DETOUR", linkedDetourCreate: true, detourRefId: "F-1",
  latStart: 6.82, lonStart: 101.21, latEnd: 6.83, lonEnd: 101.23,
  coordinates: [[101.21, 6.82], [101.23, 6.83]], detourName: "ทางเลี่ยงทดสอบ", directionMode: "FORWARD_ONLY",
  detourMeta: { start_point_photo: { url: "https://example.invalid/a" }, end_point_photo: { url: "https://example.invalid/b" } },
};

function testEdge({ race = false, archived = false, linkErrors = false } = {}) {
  const rows = new Map<string, Record<string, unknown>>();
  const links = new Set(["D-before"]);
  const writes: string[] = [];
  let appendCount = 0;
  let handler!: (request: Request) => Promise<Response>;
  const client = {
    from(table: string) {
      expect(table).toBe("doh_detour_routes");
      return {
        select: () => ({ eq: (_column: string, id: string) => ({
          single: async () => ({ data: rows.get(id) }),
          is: () => ({ maybeSingle: async () => {
            const data = rows.get(id);
            return { data: data?.deleted_at ? null : data };
          } }),
        }) }),
        insert: async (row: Record<string, unknown>) => {
          const id = String(row.id);
          writes.push(id);
          if (race || archived) {
            rows.set(id, { ...row, deleted_at: archived ? "2026-11-26" : null });
            return { error: { code: "23505" } };
          }
          rows.set(id, row);
          return { error: null };
        },
        upsert: () => { throw new Error("Linked create must not overwrite a route"); },
      };
    },
    rpc: async (name: string, args: { p_flood_id: string; p_detour_id: string }) => {
      expect(name).toBe("doh_append_event_detour_link");
      expect(args.p_flood_id).toBe("F-1");
      expect(rows.has(args.p_detour_id)).toBe(true);
      appendCount++;
      if (appendCount === 1 && !race) {
        return linkErrors ? { data: null, error: { code: "22023" } } : { data: false, error: null };
      }
      links.add(args.p_detour_id);
      return { data: true, error: null };
    },
  };
  runInNewContext(edgeCode, {
    exports: {},
    require: (name: string) => {
      if (name.endsWith("/closure-photo-jpeg.ts")) return {};
      if (name.endsWith("/closure-import-draft.ts")) return {
        closureImportDraft: () => { throw new Error("Closure import must not run during linked detour actions"); },
      };
      expect(name).toContain("@supabase/supabase-js");
      return { createClient: () => client };
    },
    Deno: {
      env: { get: () => "test-value" },
      serve: (callback: typeof handler) => { handler = callback; },
    },
    Response, URL, console, crypto, TextEncoder, atob, btoa,
  });
  const submit = (body = payload) => handler(new Request("https://example.invalid/hdms-api", {
    method: "POST", body: JSON.stringify({ action: "upsertRouteAction", args: [body], light: true }),
  }));
  return { submit, rows, links, writes };
}

for (const linkErrors of [false, true]) {
  test(`Edge acknowledges a saved row without confirming an unsuccessful append (RPC ${linkErrors ? "error" : "false"})`, async () => {
    const { submit, rows, links, writes } = testEdge({ linkErrors });
    const first = await submit();
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ success: true, savedId: payload.id, detourLinkState: "PENDING" });
    expect([...links]).toEqual(["D-before"]);
    expect(rows.get(payload.id)?.detour_meta).toEqual(payload.detourMeta);

    for (let i = 0; i < 2; i++) {
      const repeat = await submit();
      expect(await repeat.json()).toEqual({ success: true, savedId: payload.id, detourLinkState: "LINKED" });
    }
    expect(writes).toEqual([payload.id]);
    expect(rows.size).toBe(1);
    expect([...links]).toEqual(["D-before", payload.id]);
    expect(rows.get(payload.id)?.detour_meta).toEqual(payload.detourMeta);
  });
}

test("Edge recovers a concurrent same-ID insert, but does not relink an archived row", async () => {
  const race = testEdge({ race: true });
  expect(await (await race.submit()).json()).toEqual({ success: true, savedId: payload.id, detourLinkState: "LINKED" });
  expect([...race.links]).toEqual(["D-before", payload.id]);

  const archived = testEdge({ archived: true });
  expect((await archived.submit()).status).toBe(409);
  expect([...archived.links]).toEqual(["D-before"]);
  expect(archived.rows.get(payload.id)?.deleted_at).toBeTruthy();
});

const validatorCode = ts.transpileModule(
  readFileSync("supabase/functions/hdms-api/closure-import-draft.ts", "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;

function testClosureEdge({ serviceConfigured = true, publicationEnabled = false, validMedia = false }: { serviceConfigured?: boolean; publicationEnabled?: boolean;validMedia?:boolean } = {}) {
  const clients: string[] = [];
  const verifiedTokens: string[] = [];
  const queries: string[] = [];
  const publicationCalls: unknown[] = [];
  const stagingCalls:string[]=[];
  const mediaCalls:Array<[string,unknown]>=[];
  const drafts = new Map<string, unknown>();
  const exampleId = "event-synthetic";
  const validatorModule = { exports: {} };
  runInNewContext(validatorCode, validatorModule);
  let handler!: (request: Request) => Promise<Response>;
  runInNewContext(edgeCode, {
    exports: {},
    require: (name: string) => {
      if (name.endsWith("/closure-import-draft.ts")) return validatorModule.exports;
      if (name.endsWith("/closure-photo-jpeg.ts")) return {certifyClosureJpeg:async(value:string)=>{if(validMedia)return value;throw new Error("invalid synthetic JPEG");}};
      expect(name).toContain("@supabase/supabase-js");
      return {
        createClient: (_url: string, key: string) => {
          clients.push(key);
          if (key === "anon-fixture") return {
            auth: {
              getUser: async (value: string) => {
                verifiedTokens.push(value);
                if (value === "invalid-fixture") return { error: new Error("Invalid or expired"), data: { user: null } };
                return { error: null, data: { user: {
                  is_anonymous: value === "anonymous-fixture",
                  id:"99e69b90-29c2-44aa-aeed-22616bcf96ae",
                  app_metadata: { role: value === "wrong-role-fixture" ? "admin" : "road_closure_editor", road_closure_publish: value === "publisher-fixture" },
                  user_metadata: { role: "road_closure_editor" },
                } } };
              },
            },
          };
          expect(key).toBe("service-fixture");
          return {
            rpc: async (name: string, payload: unknown) => {
              if (name==="doh_reserve_closure_a2_photos") {
                mediaCalls.push([name,payload]);
                return {data:{status:"pending",slots:[
                  {side:"A",jobId:"10000000-0000-0000-0000-000000000001",path:"10000000-0000-0000-0000-000000000011.jpg"},
                  {side:"B",jobId:"10000000-0000-0000-0000-000000000002",path:"10000000-0000-0000-0000-000000000012.jpg"},
                ]},error:null};
              }
              if (name==="doh_get_closure_a2_photo_progress") return {data:{status:"pending",ready:1},error:null};
              if (name==="doh_queue_closure_a2_photo") {mediaCalls.push([name,payload]);return {data:true,error:null};}
              if (name==="doh_get_closure_a2_photo_progress") {
                mediaCalls.push([name,payload]);return {data:{status:"pending",ready:1},error:null};
              }
              expect(name).toBe("doh_publish_closure_a2_without_selected_photos");
              publicationCalls.push(payload);
              return { data:{status:"published",noticeId:"synthetic-public-id",replayed:false}, error:null };
            },
            storage:{from:(bucket:string)=>{
              expect(bucket).toBe("hdms-media-staging");
              return {
                upload:async(path:string)=>{stagingCalls.push(path);return {error:null};},
                getPublicUrl:(path:string)=>({data:{publicUrl:"https://example.invalid/staging/"+path}}),
              };
            }},
            from: (table: string) => {
              queries.push(table);
              return {
                select: () => ({ eq: (_column: string, id: string) => ({ maybeSingle: async () => {
                  return { data: table === "doh_flood_events" ? { id } : drafts.get(id) ?? null, error: null };
                } }) }),
                insert: async (row: { event_id: string; payload: unknown }) => {
                  expect(table).toBe("doh_road_closure_records");
                  if (drafts.has(row.event_id)) return { error: { code: "23505" } };
                  drafts.set(row.event_id, { ...row, revision: "synthetic-revision" });
                  return { error: null };
                },
              };
            },
          };
        },
      };
    },
    Deno: {
      env: { get: (name: string) => ({
        SUPABASE_URL: "https://test.invalid",
        SUPABASE_ANON_KEY: "anon-fixture",
        SUPABASE_SERVICE_ROLE_KEY: serviceConfigured ? "service-fixture" : undefined,
        HDMS_CLOSURE_PUBLICATION_ENABLED: publicationEnabled ? "true" : undefined,
      } as Record<string, string | undefined>)[name] },
      serve: (callback: typeof handler) => { handler = callback; },
    },
    Response, URL, console, crypto, TextEncoder, atob, btoa,
  });
  const sample = {
    eventId: exampleId, version: 1, roadMode: "MAP_AB", direction: "BOTH", route: "42", section: "test",
    begins: "2026-12-04T10:00", reason: "test", note: "", savedAt: "2026-12-04T03:00:00Z", detourIds: [],
    a: { position: [101.2, 6.8], km: "12+500", area: "test", landmark: "A", photo: "" },
    b: { position: [101.201, 6.801], km: "13+000", area: "test", landmark: "B", photo: "" },
    line: [[101.2, 6.8], [101.201, 6.801]],
  };
  const call = (action: string, token?: string, draft = sample) => handler(new Request("https://test.invalid", {
    method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify({ action, args: [{ eventId: exampleId, draft }] }),
  }));
  const expiresAt = "2090-01-01T00:00:00.000Z";
  const publish = (token?: string, withPhoto = false) => handler(new Request("https://example.invalid/hdms-api", {
    method:"POST", headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify({action:"publishClosureNoticeAction", args:[{eventId:exampleId, draft:{...sample,begins:"2020-01-01T00:00",a:{...sample.a,photo:withPhoto?"data:image/jpeg;base64,QUJD":""},b:{...sample.b,photo:withPhoto?"data:image/jpeg;base64,REVG":""}}, expiresAt,
      selectedMedia:withPhoto?{A:"data:image/jpeg;base64,QUJD",B:"data:image/jpeg;base64,REVG"}:{}}]}),
  }));
  return { call, clients, queries, verifiedTokens, drafts, exampleId, sample, publish, publicationCalls,stagingCalls,mediaCalls };
}

test("closure Edge denies missing, invalid, anonymous and wrong role before privileged database access", async () => {
  for (const action of ["getClosureDraftAction", "saveClosureDraftAction"]) {
    for (const [token, expected] of [[undefined, 401], ["invalid-fixture", 401], ["anonymous-fixture", 403], ["wrong-role-fixture", 403]] as const) {
      const { call, clients, queries, verifiedTokens } = testClosureEdge();
      expect((await call(action, token)).status).toBe(expected);
      expect(clients).toEqual(token ? ["anon-fixture"] : []);
      expect(verifiedTokens).toEqual(token ? [token] : []);
      expect(queries).toEqual([]);
    }
  }
});

test("closure Edge verifies operator before private read and insert, preserves existing draft, and does not fall back without service setup", async () => {
  const { call, clients, queries, drafts, exampleId, sample } = testClosureEdge();
  const token = "editor-fixture";
  const firstRead = await call("getClosureDraftAction", token);
  expect(firstRead.status).toBe(200);
  expect(await firstRead.json()).toEqual({ status: "missing", eventId: exampleId });
  expect(clients).toEqual(["anon-fixture", "service-fixture"]);
  expect(queries).toEqual(["doh_road_closure_records"]);
  const inserted = await call("saveClosureDraftAction", token);
  expect(inserted.status).toBe(200);
  expect(await inserted.json()).toMatchObject({ status: "draft", eventId: exampleId });
  const original = drafts.get(exampleId);
  const repeat = await call("saveClosureDraftAction", token, { ...sample, note: "do not replace" });
  expect(await repeat.json()).toEqual({ status: "exists", eventId: exampleId });
  expect(drafts.get(exampleId)).toEqual(original);
  const unconfigured = testClosureEdge({ serviceConfigured: false });
  expect((await unconfigured.call("getClosureDraftAction", token)).status).toBe(503);
  expect(unconfigured.clients).toEqual(["anon-fixture"]);
  expect(unconfigured.queries).toEqual([]);
});

test("closure publication stays off by default and only a verified publisher can invoke the atomic RPC", async () => {
  const disabled = testClosureEdge();
  expect((await disabled.publish("publisher-fixture")).status).toBe(503);
  expect(disabled.clients).toEqual([]);
  const anonymous = testClosureEdge({publicationEnabled:true});
  expect((await anonymous.publish()).status).toBe(401);
  expect(anonymous.clients).toEqual([]);
  const editor = testClosureEdge({publicationEnabled:true});
  expect((await editor.publish("editor-fixture")).status).toBe(403);
  expect(editor.clients).toEqual(["anon-fixture"]);
  const publisher = testClosureEdge({publicationEnabled:true});
  const result = await publisher.publish("publisher-fixture");
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({status:"published",noticeId:"synthetic-public-id"});
  expect(publisher.publicationCalls).toEqual([{
    p_event_id:publisher.exampleId, p_draft:{...publisher.sample,begins:"2020-01-01T00:00"},
    p_expires_at:"2090-01-01T00:00:00.000Z",
    p_public:{route_label:"ทล.42",start_label:"กม.12+500",end_label:"กม.13+000",notice:"ปิดการจราจรทั้งสองทิศทาง"},
  }]);
  expect(publisher.queries).toEqual([]);
});

test("closure operator save with an invalid selected photo does not stage or publish", async () => {
  const publisher = testClosureEdge({publicationEnabled:true});
  expect((await publisher.publish("publisher-fixture", true)).status).toBe(422);
  expect(publisher.publicationCalls).toEqual([]);
  expect(publisher.queries).toEqual([]);
});

test("shared worker addresses reserved closure photos only through their exact binding, never the flood branch", async () => {
  type Job = {id:string;external_id:string;payload:{path:string;url:string;ownerType:string;ownerId:string;closureSide:string}};
  let processWorker!: (db:unknown,job:Job)=>Promise<void>;
  runInNewContext(edgeCode + "\n capture(processStagedMedia);", {
    exports:{},
    require:()=>({}),
    capture:(value:typeof processWorker)=>{processWorker=value;},
    Deno:{env:{get:()=>"true"},serve:()=>{}},Response,URL,console,crypto,
  });
  const spy:string[]=[];
  const scope:Record<string,string>={p_event_id:"event-x",p_side:"B",p_job_id:"job-b",p_path:"stage-b.jpg"};
  let isMatched=false;
  const worker = {
    from:()=>{throw new Error("Closure cannot use the flood or detour media branch");},
    rpc:async (method:string,p:Record<string,string>)=>{
      spy.push(method);
      if (method==="doh_lookup_closure_a2_photo") {
        expect(p).toEqual(scope);
        return {data:isMatched,error:null};
      }
      expect(method).toBe("doh_complete_closure_a2_photo");
      expect(p).toEqual({...scope,p_drive_url:"https://lh3.googleusercontent.com/d/photo_fixture_b"});
      return {data:{status:"published"},error:null};
    },
    storage:{from:(name:string)=>{
      expect(name).toBe("hdms-media-staging");
      return {remove:async (paths:string[])=>{expect(paths).toEqual(["stage-b.jpg"]);spy.push("cleanup-b");return {error:null};}};
    }},
  };
  const job={id:"job-b",external_id:"photo_fixture_b",payload:{path:"stage-b.jpg",url:"https://example.invalid/stage-b.jpg",
    ownerType:"CLOSURE_A2",ownerId:"event-x",closureSide:"B"}};
  const blocked=await processWorker(worker,job).then(()=>"accepted",(error:unknown)=>String(error));
  expect(blocked).toContain("Closure A2 media has no saved record yet");
  expect(spy).toEqual(["doh_lookup_closure_a2_photo"]);
  isMatched=true;
  await processWorker(worker,job);
  expect(spy).toEqual(["doh_lookup_closure_a2_photo","doh_lookup_closure_a2_photo","doh_complete_closure_a2_photo","cleanup-b"]);
});

test("one verified Save stages both selected slots into the existing bucket and returns pending, not published",async()=>{
  const w=testClosureEdge({publicationEnabled:true,validMedia:true});
  const result=await w.publish("publisher-fixture",true);
  expect(result.status).toBe(202);
  expect(await result.json()).toEqual({status:"pending"});
  expect(w.stagingCalls).toEqual(["10000000-0000-0000-0000-000000000011.jpg","10000000-0000-0000-0000-000000000012.jpg"]);
  expect(w.mediaCalls.map(x=>x[0])).toEqual(["doh_reserve_closure_a2_photos","doh_queue_closure_a2_photo","doh_queue_closure_a2_photo"]);
  expect(w.mediaCalls.slice(1).map(x=>(x[1] as Record<string,unknown>).p_side)).toEqual(["A","B"]);
  expect(w.publicationCalls).toEqual([]);
  const status=await w.call("getClosurePublicationAction","publisher-fixture");
  expect(await status.json()).toEqual({status:"pending",ready:1});
});