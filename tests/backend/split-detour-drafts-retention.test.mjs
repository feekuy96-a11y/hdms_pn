import assert from "node:assert/strict";
import { test } from "node:test";
import { planSplitMediaRetentionDryRun as plan } from "../../supabase/functions/hdms-split-detour-drafts/retention-dry-run.ts";

const day = 24 * 3600 * 1000;
const base = Date.UTC(2026, 10, 28);
const name = (i) => "D2-00000000-0000-4000-8000-000000000042/00000000-0000-4000-8000-" + String(i).padStart(12,"0") + "/ab/start";
const obj = (i, index = 0, changedAt = base - 4 * day) => ({ path: name(i), immutableVersion: "opaque:" + index, modifiedAt: changedAt });
const inventory = (time, objects, references = []) => ({ bucket:"hdms-split-detour-drafts-private", observedAt:time,
  completeObjectListing:true, completeAllGenerationReferences:true, objects, references });

test("only unchanged, aged, unreferenced objects in two complete inventories become dry-run candidates", () => {
  const previous = inventory(base, [obj(1),obj(2),obj(3),obj(4),obj(5,0,base-day),obj(6,0)], [name(2)]);
  const current = inventory(base+day, [obj(1),obj(2),obj(3),obj(4,1),obj(5,0,base-day),obj(7)], [name(3)]);
  assert.deepEqual(plan(previous,current), { candidates:[{path:name(1),immutableVersion:"opaque:0"}],
    protectedReferences:2, protectedRecent:1, protectedChanged:2 });
});

test("missing or stale observations, malformed object identities, and partial reference lists fail closed", () => {
  const previous = inventory(base,[obj(1)]);
  const current = inventory(base+day,[obj(1)]);
  for (const changed of [
    { completeAllGenerationReferences:false }, { completeObjectListing:false }, { references:["foreign/blob"] }, { references:[name(2)] },
    { objects:[obj(1),obj(1)] }, { objects:[{ ...obj(1), immutableVersion:"" }] },
    { observedAt:base+day-1 }, { bucket:"hdms-media-staging" },
  ]) assert.throws(() => plan(previous,{ ...current,...changed }));
});
