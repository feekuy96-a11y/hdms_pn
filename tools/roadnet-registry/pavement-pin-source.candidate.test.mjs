import assert from "node:assert/strict";
import test from "node:test";
import { ROADNET_CSV_HEADERS } from "./roadnet-csv.mjs";
import { previewRoadnetPinnedSide } from "./pavement-pin-source.candidate.mjs";

const registryPiece = { districtCode: "991", roadNo: "0097", csNo: "0201", startMm: 0, endMm: 300000 };
const piece = { district: "991", route: "0097", control: "0201", fromMm: 50000, toMm: 200000 };
const left = [[101.26, 6.88], [101.265, 6.88], [101.27, 6.88]];
const right = left.map(([x,y]) => [x, y + 0.0001]);
const leftFeature = { piece, verified: true, id: "L-confirmed", revision: 3, side: "LEFT", travel: "INCREASING",
  vertexOrder: "INCREASING", coordinates: left };
const rightFeature = { ...leftFeature, id: "R-confirmed", side: "RIGHT", travel: "DECREASING", coordinates: right };
const selection = { piece, side: "RIGHT", travel: "DECREASING", featureId: rightFeature.id,
  revision: rightFeature.revision, a: right.at(-1), b: right[0] };
const observed = ["0+050", "0+200", "0.150", "0.450", "6", "2", "4", "", "", "", "", "", "", "", "", "", "", "not-for-map"];
const csv = rows => Buffer.from([ROADNET_CSV_HEADERS.pavement.join(","), ...rows.map(row => row.join(","))].join("\r\n") + "\r\n");
const packet = { pavementBytes: csv([observed]), registryPiece,
  approval: { verified: true, piece, structure: "DIVIDED" }, selection, features: [leftFeature, rightFeature] };

test("exact Roadnet CSV row + authorized side + pins produces display-ready unchanged geometry and sourced count", () => {
  const r = previewRoadnetPinnedSide(packet);
  assert.equal(r.status, "preview");
  assert.deepEqual(r.feature.geometry, { type: "LineString", coordinates: right.toReversed() });
  assert.deepEqual(r.feature.properties, { ...piece, side: "RIGHT", travel: "DECREASING", laneCount: 4, revision: 3 });
  assert.ok(!JSON.stringify(r).includes("not-for-map"));
});

test("gaps or ambiguity in the supplied authoritative inputs never switch sides or estimate a range", () => {
  assert.equal(previewRoadnetPinnedSide({ ...packet, features: [leftFeature] }).status, "unverified_geometry");
  assert.equal(previewRoadnetPinnedSide({ ...packet, selection: { ...selection, a: left.at(-1), b: left[0] } }).status,
    "pins_not_on_verified_endpoints");
  assert.equal(previewRoadnetPinnedSide({ ...packet, approval: { ...packet.approval, verified: false } }).status, "unverified_piece");
  assert.equal(previewRoadnetPinnedSide({ ...packet, registryPiece: { ...registryPiece, csNo: "201" } }).status, "unverified_piece");
  assert.equal(previewRoadnetPinnedSide({ ...packet, pavementBytes: csv([["0+050", "0+201", ...observed.slice(2)]]) }).status,
    "unmatched_inventory_piece");
  assert.equal(previewRoadnetPinnedSide({ ...packet, pavementBytes: csv([observed, ["0+150", ...observed.slice(1)]]) }).status,
    "unreviewed_pavement");
});
