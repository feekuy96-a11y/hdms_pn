import assert from "node:assert/strict";
import test from "node:test";
import { composePublicSplitDetours as compose } from "../../lib/public-split-detour-reader.mjs";

const canonical = {
  detourRoutes: [{ id: "old", title: "Old route" }, { id: "split", detour_meta: { end_point_photo: "do-not-leak" } }],
  floodRoutes: [{ id: "F" }],
  eventDetourLinks: [{ detourId: "old" }, { detourId: "split" }],
};
const reverse = {
  direction: "REVERSE", endpoints: { START: [101.3, 6.9], END: [101.2, 6.8] },
  line: [[101.3, 6.9], [101.2, 6.8]], photos: [{ slot: "END", publicAssetId: "publicReverseEndAssetOnly_01" }],
};
const legacy = { kind: "legacy", routeId: "old", publication: null };
const row = { routeId: "split", revision: 5, active: true, directions: [reverse] };
const managed = { kind: "managed", routeId: "split", revision: 5, publication: row };
const snap = (...splitPublications) => ({ publicPayload: canonical, splitPublications });
const on = { enabled: true };

test("off returns the exact legacy payload without requiring any new data", () => {
  assert.strictEqual(compose({ publicPayload: canonical }).payload, canonical);
  assert.strictEqual(compose(snap(null), { enabled: "true" }).payload, canonical);
});
test("only selected published direction/slot is emitted and legacy data and links are intact", () => {
  const { payload } = compose(snap(legacy, managed), on);
  assert.deepEqual(payload.detourRoutes, [canonical.detourRoutes[0]]);
  assert.deepEqual(payload.eventDetourLinks, [canonical.eventDetourLinks[0]]);
  assert.strictEqual(payload.floodRoutes, canonical.floodRoutes);
  assert.equal(payload.publicSplitDetours[0].routeId, "split");
  assert.deepEqual(Object.keys(payload.publicSplitDetours[0].directions), ["REVERSE"]);
  assert.deepEqual(Object.keys(payload.publicSplitDetours[0].directions.REVERSE.photos), ["END"]);
  assert.doesNotMatch(JSON.stringify(payload), /do-not-leak/);
});
test("withdrawn, missing and stale managed publication never reveals former legacy route", () => {
  for (const publication of [null, undefined, { ...row, active: false }, { ...row, revision: 4 }]) {
    const { payload } = compose(snap(legacy, { ...managed, publication }), on);
    assert.deepEqual(payload.publicSplitDetours, []);
    assert.deepEqual(payload.detourRoutes, [canonical.detourRoutes[0]]);
    assert.deepEqual(payload.eventDetourLinks, [canonical.eventDetourLinks[0]]);
  }
});
test("split adapter errors and private/unmapped ID mix-ups fail closed; never fall back", () => {
  for (const input of [snap(legacy), snap(legacy, legacy), snap(legacy, { ...managed, routeId: "private" }),
    snap({ ...legacy, publication: row }, managed), { publicPayload: canonical }]) {
    assert.deepEqual(compose(input, on), { kind: "unavailable" });
  }
});
