import { strict as assert } from "node:assert";
import { test } from "node:test";
import { savedHighwayOppositeCoordinates, saveHighwayCarriagewayPair } from "../lib/highway-schema.ts";

const forward = [[101.20, 6.84], [101.26, 6.88], [101.32, 6.92]];
const reverse = [[101.32, 6.921], [101.26, 6.881], [101.20, 6.841]];
const fixture = () => [{
  type: "Feature", id: "geojson-main",
  properties: { feature_id: "main", section_group_id: "group-42", direction_code: "BOTH", branch_type: "MAIN_CARRIAGEWAY", section_name: "ตอนทดสอบ", route_no: "42", km_start: "0+000", km_end: "1+000", km_calibration: [{ id: "cal-1", km: "0+000", meters: 0, coord: forward[0] }] },
  geometry: { type: "LineString", coordinates: forward },
}, {
  type: "Feature", properties: { feature_id: "sentinel", section_group_id: "other", section_name: "สายอื่น", route_no: "43", remarks: "don't change" },
  geometry: { type: "LineString", coordinates: [[101.5, 6.8], [101.6, 6.9]] },
}];

test("new and repeated opposite-carriageway save keeps exactly one stable direction pair", () => {
  const features = fixture();
  const sentinel = structuredClone(features[1]);
  assert.equal(saveHighwayCarriagewayPair(features, "MAIN_HIGHWAY", 0, forward, reverse, true), true);
  assert.equal(features.length, 3);
  const reverseId = features[2].properties.feature_id;
  assert.notEqual(reverseId, "main");
  assert.equal(features[2].id, undefined);
  assert.equal(features[2].properties.km_calibration, undefined);
  assert.equal(features[0].properties.direction_code, "A_TO_B");
  assert.equal(features[2].properties.direction_code, "B_TO_A");
  assert.equal(features[0].properties.section_group_id, features[2].properties.section_group_id);
  const changed = [...reverse.slice(0, 1), [101.27, 6.882], ...reverse.slice(2)];
  features[2].properties.remarks = "preserve existing reverse metadata";
  assert.equal(saveHighwayCarriagewayPair(features, "MAIN_HIGHWAY", 0, forward, changed, true), true);
  assert.equal(features.length, 3);
  assert.equal(features[2].properties.feature_id, reverseId);
  assert.equal(features[2].properties.remarks, "preserve existing reverse metadata");
  assert.deepEqual(features[2].geometry.coordinates, changed);
  assert.deepEqual(features[1], sentinel);
  assert.equal(saveHighwayCarriagewayPair(features, "MAIN_HIGHWAY", 2, changed, forward, false), true);
  assert.equal(features[0].properties.feature_id, "main");
  assert.equal(features[2].properties.feature_id, reverseId);
  assert.equal(features[2].properties.direction_code, "B_TO_A");
  assert.equal(features[0].properties.direction_code, "A_TO_B");
  assert.deepEqual(features[1], sentinel);
});

test("unresolved, ambiguous, and already-duplicated pairs leave every byte of input unchanged", () => {
  const features = fixture();
  const unchanged = structuredClone(features);
  assert.equal(saveHighwayCarriagewayPair(features, "MAIN_HIGHWAY", 0, forward, [], true), false);
  assert.equal(saveHighwayCarriagewayPair(features, "MAIN_HIGHWAY", 0, forward, [[101, 100], [102, 7]], true), false);
  assert.deepEqual(features, unchanged);
  const duplicate = structuredClone(features[0]);
  features.push(duplicate);
  const ambiguous = structuredClone(features);
  assert.equal(saveHighwayCarriagewayPair(features, "MAIN_HIGHWAY", 0, forward, reverse, true), false);
  assert.deepEqual(features, ambiguous);
});

test("only canonical unique persisted opposite coordinates hydrate; legacy duplicates stay unresolved", () => {
  const features = fixture();
  assert.deepEqual(savedHighwayOppositeCoordinates(features, 0), []);
  assert.equal(saveHighwayCarriagewayPair(features, "MAIN_HIGHWAY", 0, forward, reverse, true), true);
  assert.deepEqual(savedHighwayOppositeCoordinates(features, 0), reverse);
  assert.deepEqual(savedHighwayOppositeCoordinates(features, 2), forward);
  features.push(structuredClone(features[2]));
  assert.deepEqual(savedHighwayOppositeCoordinates(features, 0), []);
});
