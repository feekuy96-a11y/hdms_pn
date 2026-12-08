import assert from "node:assert/strict";
import test from "node:test";
import { previewExactHighwayPiece } from "./pavement-piece-preview.candidate.mjs";

const piece = { district: "001", route: "0007", control: "0201", fromMm: 20000, toMm: 120000 };
const separated = lat => [[101.26, lat], [101.265, lat], [101.27, lat]];
const left = separated(6.88), right = separated(6.8801);
const base = { piece, revision: 3, verified: true, vertexOrder: "INCREASING" };
const L = { ...base, id: "left", side: "LEFT", travel: "INCREASING", coordinates: left };
const R = { ...base, id: "right", side: "RIGHT", travel: "DECREASING", coordinates: right };
const BOTH = { ...base, id: "center", side: "BOTH", travel: "BOTH", coordinates: left };
const two = { piece, verified: true, structure: "UNDIVIDED", lanes: { total: 2, left: 1, right: 1 } };
const four = { ...two, structure: "DIVIDED", lanes: { total: 4, left: 2, right: 2 } };
const six = { ...four, lanes: { total: 6, left: 2, right: 4 } };
const selection = (feature, travel = feature.travel) => ({
  piece, side: feature.side, featureId: feature.id, revision: feature.revision, travel,
  a: travel === "INCREASING" ? feature.coordinates[0] : feature.coordinates.at(-1),
  b: travel === "INCREASING" ? feature.coordinates.at(-1) : feature.coordinates[0],
});

test("undivided two-lane returns one confirmed geometry in either direction without mutation", () => {
  const forward = previewExactHighwayPiece(two, [BOTH], selection(BOTH, "INCREASING"));
  const reverse = previewExactHighwayPiece(two, [BOTH], selection(BOTH, "DECREASING"));
  assert.equal(forward.status, "preview");
  assert.equal(reverse.status, "preview");
  assert.deepEqual(forward.coordinates, left);
  assert.deepEqual(reverse.coordinates, left.toReversed());
  assert.equal(forward.laneCount, 2);
  reverse.coordinates[0][0] = 0;
  assert.equal(BOTH.coordinates.at(-1)[0], 101.27);
});

test("confirmed divided four and unequal six retain side-specific lane counts and stored geometry", () => {
  assert.equal(previewExactHighwayPiece(four, [L, R], selection(L)).laneCount, 2);
  assert.equal(previewExactHighwayPiece(four, [R, L], selection(R)).laneCount, 2);
  assert.equal(previewExactHighwayPiece(six, [R, L], selection(L)).laneCount, 2);
  const reverse = previewExactHighwayPiece(six, [L, R], selection(R));
  assert.equal(reverse.laneCount, 4);
  assert.deepEqual(reverse.coordinates, right.toReversed());
  assert.equal(previewExactHighwayPiece(six, [L, R], selection(L, "DECREASING")).status, "wrong_direction");
});

test("parallel wrong side about 11 m away cannot be selected or accepted by pin proximity", () => {
  assert.equal(previewExactHighwayPiece(four, [R], selection(L)).status, "unverified_geometry");
  assert.equal(previewExactHighwayPiece(four, [L, R], { ...selection(L), featureId: R.id }).status, "unverified_geometry");
  assert.equal(previewExactHighwayPiece(four, [L, R], {
    ...selection(L), a: right[0], b: right.at(-1),
  }).status, "pins_not_on_verified_endpoints");
  assert.equal(previewExactHighwayPiece(four, [L, { ...R, coordinates: left.toReversed() }], selection(L)).status, "unverified_geometry");
});

test("ambiguous scope, stale revision, missing separation, unknown counts, and inferred inner stations are rejected", () => {
  for (const [ledger, features, request, expected] of [
    [four, [L, R, { ...L, id: "duplicate" }], selection(L), "unverified_geometry"],
    [four, [L, R], { ...selection(L), revision: 2 }, "unverified_geometry"],
    [four, [L, R, { ...L, piece: { ...piece, toMm: piece.toMm + 1000 } }], selection(L), "ambiguous_pieces"],
    [{ ...four, structure: null }, [L, R], selection(L), "unverified_structure"],
    [{ ...four, lanes: { total: 4, left: 0, right: 2 } }, [L, R], selection(L), "unverified_lanes"],
    [four, [L, R], { ...selection(L), piece: { ...piece, fromMm: piece.fromMm + 1 } }, "unverified_piece"],
    [four, [L, R], { ...selection(L), a: left[1] }, "pins_not_on_verified_endpoints"],
    [four, [L, R], { ...selection(L), piece: { ...piece, control: "201" } }, "unverified_piece"],
    [four, [L, { ...R, verified: false }], selection(L), "unverified_geometry"],
    [four, [L, { ...R, travel: "INCREASING" }], selection(L), "unverified_geometry"],
  ]) assert.equal(previewExactHighwayPiece(ledger, features, request).status, expected);
});

test("pins within the endpoint tolerance do not create synthetic connector vertices", () => {
  const pin = [left[0][0], left[0][1] + 0.00001];
  const result = previewExactHighwayPiece(four, [L, R], { ...selection(L), a: pin });
  assert.equal(result.status, "preview");
  assert.deepEqual(result.coordinates, left);
});
