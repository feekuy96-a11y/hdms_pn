import assert from "node:assert/strict";
import test from "node:test";
import { readPublicSplitDetourProjection as read } from "../../lib/public-split-detour-projection.mjs";

const route = { routeId: "D-allowed", revision: 3 };
const a = "approvedAssetForwardStart_001";
const b = "approvedAssetReverseEnd_001";
const f = {
  direction: "FORWARD", endpoints: { START: [101.2, 6.8], END: [101.3, 6.9] },
  line: [[101.2, 6.8], [101.3, 6.9]],
  photos: [{ slot: "START", publicAssetId: a, privateUrl: "sensitive" }],
  privateDraftId: "no-drop-in",
};
const r = {
  direction: "REVERSE", endpoints: { START: [101.301, 6.901], END: [101.201, 6.801] },
  line: [[101.301, 6.901], [101.201, 6.801]],
  photos: [{ slot: "END", publicAssetId: b }],
};
const row = (...directions) => ({ ...route, active: true, directions, ownerId: "never-project" });

test("unmanaged routes preserve the existing legacy reader; withdrawn or stale ones never fall back", () => {
  assert.deepEqual(read(null, route), { kind: "legacy" });
  assert.deepEqual(read(undefined, route), { kind: "unavailable" });
  assert.deepEqual(read({ ...row(f), active: false }, route), { kind: "unavailable" });
  assert.deepEqual(read(row(f), { ...route, revision: 4 }), { kind: "unavailable" });
  assert.deepEqual(read(row(f), { ...route, routeId: "D-other" }), { kind: "unavailable" });
});
test("one published direction and one selected photo mean exactly one direction and one photo", () => {
  const output = read(row(r), route);
  assert.deepEqual(output, { kind: "published", directions: {
    REVERSE: { endpoints: r.endpoints, line: r.line, photos: { END: { publicAssetId: b } } },
  } });
});
test("four independent endpoints remain independent, with neither private nor unselected photo fields", () => {
  const output = read(row(f, r), route);
  assert.equal(output.kind, "published");
  assert.deepEqual(output.directions.FORWARD.endpoints, f.endpoints);
  assert.deepEqual(output.directions.REVERSE.endpoints, r.endpoints);
  assert.deepEqual(output.directions.FORWARD.photos, { START: { publicAssetId: a } });
  assert.deepEqual(output.directions.REVERSE.photos, { END: { publicAssetId: b } });
  assert.doesNotMatch(JSON.stringify(output), /sensitive|no-drop-in|never-project/);
});
test("no photos is supported; duplicate slots/directions and raw storage URLs fail closed", () => {
  assert.deepEqual(read(row({ ...f, photos: [] }), route).directions.FORWARD.photos, {});
  for (const value of [row(f, f), row(),
    row({ ...f, photos: [f.photos[0], f.photos[0]] }),
    row({ ...f, photos: [{ slot: "END", publicAssetId: "https://example.invalid/storage/private?a=token" }] }),
    row({ ...f, endpoints: { START: [0, 0], END: [101.3, 6.9] } }),
  ]) assert.deepEqual(read(value, route), { kind: "unavailable" });
});
