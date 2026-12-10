import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { expect, test } from "@playwright/test";
import * as siteOwnerGuard from "../../supabase/functions/_shared/hdms-site-owner-guard.mjs";

const edgeSource = readFileSync("supabase/functions/hdms-api/index.ts", "utf8");
const edgeCode = ts.transpileModule(edgeSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
function loadClosureHelper(name: string) {
  const exports = {};
  const code = ts.transpileModule(readFileSync("supabase/functions/hdms-api/" + name, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(code, { exports, atob, btoa });
  return exports;
}
const closureDraft = loadClosureHelper("closure-import-draft.ts");
const closurePhoto = loadClosureHelper("closure-photo-jpeg.ts");

const payload = {
  id: "D-808f2278-c99e-4269-af57-e5f33e0fa6bc", recordType: "DETOUR", linkedDetourCreate: true, detourRefId: "F-1",
  latStart: 6.82, lonStart: 101.21, latEnd: 6.83, lonEnd: 101.23,
  coordinates: [[101.21, 6.82], [101.23, 6.83]], detourName: "ทางเลี่ยงทดสอบ", directionMode: "FORWARD_ONLY",
  detourMeta: { start_point_photo: { url: "https://example.invalid/a" }, end_point_photo: { url: "https://example.invalid/b" } },
};

const ownerId = "1b00692d-f724-4269-a36f-33ad3148f3e5";
function testEdge({ race = false, archived = false, linkErrors = false, ownerStage = false } = {}) {
  const authChecks: string[] = [];
  const clientKeys: string[] = [];
  const env: Record<string, string | undefined> = {
    SUPABASE_URL: "https://synthetic.invalid",
    SUPABASE_ANON_KEY: "synthetic-public-key",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-key",
    HDMS_SITE_OWNER_ROUTE_STAGE: ownerStage ? "1" : undefined,
    HDMS_SITE_OWNER_USER_ID: ownerId,
  };
  const rows = new Map<string, Record<string, unknown>>();
  const links = new Set(["D-before"]);
  const writes: string[] = [];
  const offices = new Map<string, Record<string, unknown>>();
  let appendCount = 0;
  let handler!: (request: Request) => Promise<Response>;
  const client = {
    from(table: string) {
      if (table === "doh_offices") {
        return { upsert: async (row: Record<string, unknown>) => {
          offices.set(String(row.id), row);
          return { error: null };
        } };
      }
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
      if (name === "../_shared/hdms-site-owner-guard.mjs") return siteOwnerGuard;
      if (name === "./closure-import-draft.ts") return closureDraft;
      if (name === "./closure-photo-jpeg.ts") return closurePhoto;
      expect(name).toContain("@supabase/supabase-js");
      return { createClient: (_url: string, key: string) => {
        clientKeys.push(key);
        if (key === "synthetic-public-key") {
          return { auth: { getUser: async (token: string) => {
            authChecks.push(token);
            return { data: { user: { id: token === "fixture.confirmed.owner" ? ownerId : "other-account",
              email_confirmed_at: "2026-12-01T00:00:00Z", is_anonymous: false } }, error: null };
          } } };
        }
        expect(key).toBe("synthetic-service-key");
        return client;
      } };
    },
    Deno: {
      env: { get: (key: string) => env[key] },
      serve: (callback: typeof handler) => { handler = callback; },
    },
    Response, URL, console, crypto,
  });
  const invoke = (action: string, args: unknown[], bearer?: string) => handler(new Request("https://example.invalid/hdms-api", {
    method: "POST", headers: bearer ? { Authorization: `Bearer ${bearer}` } : undefined,
    body: JSON.stringify({ action, args, light: true }),
  }));
  const submit = (body = payload, bearer?: string) => invoke("upsertRouteAction", [body], bearer);
  const status = (bearer?: string) => handler(new Request("https://example.invalid/hdms-api", {
    method: "POST", headers: bearer ? { Authorization: `Bearer ${bearer}` } : undefined,
    body: JSON.stringify({ action: "getSiteOwnerRouteStatusAction", args: [] }),
  }));
  return { submit, invoke, status, rows, links, offices, writes, authChecks, clientKeys };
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

test("staged route write uses the existing handler only after verifying the exact native owner", async () => {
  const stage = testEdge({ ownerStage: true });
  expect((await stage.submit()).status).toBe(403);
  expect((await stage.submit(payload, "fixture.wrong.owner")).status).toBe(403);
  expect(stage.writes).toEqual([]);
  expect(stage.authChecks).toEqual(["fixture.wrong.owner"]);
  expect(stage.clientKeys).not.toContain("synthetic-service-key");
  expect((await stage.submit(payload, "fixture.confirmed.owner")).status).toBe(200);
  expect(stage.authChecks.at(-1)).toBe("fixture.confirmed.owner");
  expect(stage.clientKeys.at(-1)).toBe("synthetic-service-key");
  expect(stage.writes).toEqual([payload.id]);
});

test("owner status is off on normal deployments and never uses a privileged client", async () => {
  const normal = testEdge();
  expect((await normal.status()).status).toBe(404);
  expect(normal.clientKeys).toEqual([]);
  const staged = testEdge({ ownerStage: true });
  expect(await (await staged.status()).json()).toEqual({ owner: false });
  expect(await (await staged.status("fixture.wrong.owner")).json()).toEqual({ owner: false });
  expect(await (await staged.status("fixture.confirmed.owner")).json()).toEqual({ owner: true });
  expect(staged.writes).toEqual([]);
  expect(staged.clientKeys).not.toContain("synthetic-service-key");
});


test("other interactive admin actions verify the exact owner before the existing writer", async () => {
  const staged = testEdge({ ownerStage: true });
  const actions = ['replaceEventDetourLinksAction', 'upsertMitigationProjectAction', 'deleteMitigationProjectAction', 'updateHighwayLayerAction', 'deleteHighwayLayerAction', 'updateMapStyleAction', 'saveOfficeAction', 'deleteOfficeAction', 'updateSystemSettingsAction'];
  for (const action of actions) {
    expect((await staged.invoke(action, [])).status).toBe(403);
    expect((await staged.invoke(action, [], "fixture.wrong.owner")).status).toBe(403);
  }
  expect(staged.clientKeys).not.toContain("synthetic-service-key");
  const sample = { id: "TEST-OFFICE", name: "Sample office", type: "DISTRICT", lat: 6.8, lon: 101.2 };
  const valid = await staged.invoke("saveOfficeAction", [sample], "fixture.confirmed.owner");
  expect(valid.status).toBe(200);
  expect(await valid.json()).toMatchObject({ success: true });
  expect(staged.offices.get(sample.id)).toMatchObject(sample);
  const edited = { ...sample, name: "Edited sample office" };
  expect((await staged.invoke("saveOfficeAction", [edited], "fixture.confirmed.owner")).status).toBe(200);
  expect(staged.offices.size).toBe(1);
  expect(staged.offices.get(sample.id)).toMatchObject(edited);
});

test("staged media and job controls do not expose receipts or run privileged operations to a non-owner", async () => {
  const staged = testEdge({ ownerStage: true });
  for (const action of ["uploadExternalMediaAction", "deleteExternalMediaAction", "getExternalJobsAction", "retryExternalJobAction"]) {
    expect((await staged.invoke(action, [])).status).toBe(403);
    expect((await staged.invoke(action, [], "fixture.wrong.owner")).status).toBe(403);
  }
  expect(staged.clientKeys).not.toContain("synthetic-service-key");
  // An authorized caller reaches the existing retry validation, not the database.
  const invalid = await staged.invoke("retryExternalJobAction", ["not-a-job-id"], "fixture.confirmed.owner");
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: "Invalid job ID" });
  // Existing scheduler and UI share this queue nudge; it is not routed through
  // the browser account gate. The VM deliberately starts no background jobs.
  const sync = await staged.invoke("syncReportingRowAction", [{ recordId: "system-worker-heartbeat" }]);
  expect(sync.status).toBe(200);
  expect(await sync.json()).toMatchObject({ success: true, queued: true });
});
