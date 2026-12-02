import assert from "node:assert/strict";
import { test } from "node:test";
import { accessCodeMatches, parseInput, validAccessCode } from "../../supabase/functions/hdms-split-detour/contract.ts";

const start = { coord: [101.231, 6.77], caption: "ต้นทาง" };
const end = { coord: [101.236, 6.79], caption: "ปลายทาง" };
const save = { action: "save", detourId: "D-synthetic-test", direction: "ab", expectedRevision: 0,
  details: { start, end, roadSide:"left", line: [start.coord, [101.234, 6.78], end.coord] } };

test("accepts only an exact read shape and a bounded operator-entered save", () => {
  assert.deepEqual(parseInput({ action: "read", detourId: save.detourId }), { action: "read", detourId: save.detourId });
  assert.throws(() => parseInput({ action: "read", detourId: "../other" }));
  assert.throws(() => parseInput({ action: "read", detourId: save.detourId, direction: "ab" }));
  assert.equal(parseInput(save).details.start.caption, "ต้นทาง");
  assert.equal(parseInput(save).details.roadSide, "left");
  assert.throws(() => parseInput({ ...save, details: { ...save.details, roadSide: undefined } }));
  assert.throws(() => parseInput({ ...save, details: { ...save.details, roadSide: "ab" } }));
  assert.throws(() => parseInput({ ...save, expectedRevision: 1.1 }));
});

test("BA is stored in travel order, and the caller cannot supply photo URLs or paths", () => {
  const reverse = { ...save, direction: "ba", details: { start: end, end: start, roadSide:"right", line: [...save.details.line].reverse() } };
  assert.deepEqual(parseInput(reverse).details.start.coord, end.coord);
  assert.throws(() => parseInput({ ...reverse, details: { ...reverse.details, line: save.details.line } }));
  for (const key of ["url", "photoPath"]) {
    assert.throws(() => parseInput({ ...save, details: { ...save.details, start: { ...start, [key]: "/untrusted/location" } } }));
  }
});

test("accept a new PNG or retain the same slot, never both; reject mislabeled content", () => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8Z6RYAAAAASUVORK5CYII=";
  const newPhoto = { mimeType: "image/png", dataBase64: png };
  assert.ok(parseInput({ ...save, details: { ...save.details, start: { ...start, newPhoto } } }).details.start.photo.bytes.length);
  assert.equal(parseInput({ ...save, details: { ...save.details, start: { ...start, keepPhoto: true } } }).details.start.keepPhoto, true);
  assert.throws(() => parseInput({ ...save, details: { ...save.details, start: { ...start, newPhoto, keepPhoto: true } } }));
  assert.throws(() => parseInput({ ...save, details: { ...save.details, start: { ...start, newPhoto: { ...newPhoto, mimeType: "image/jpeg" } } } }));
});

test("server compares only correctly-sized access code and fails closed for absence/mismatch", async () => {
  const key = "A".repeat(43);
  assert.ok(validAccessCode(key)); // shape only; provisioning must use CSPRNG
  assert.equal(await accessCodeMatches(null, key), false);
  assert.equal(await accessCodeMatches(key, ""), false);
  assert.equal(await accessCodeMatches("A".repeat(42) + "B", key), false);
  assert.equal(await accessCodeMatches(key, key), true);
});
