import { strict as assert } from "node:assert";
import { test } from "node:test";
import { clipHighwayReference } from "../lib/clip-highway-reference.ts";

const p = (x, y = 0) => [101 + x * 0.001, 7 + y * 0.001];
const line = [p(0), p(1), p(1, 1), p(2, 1)];
test("clips only selected reference, preserves bends and A/B order", () => {
  const a = p(0.5);
  const b = p(1.5, 1);
  const expected = [a, line[1], line[2], b];
  assert.deepEqual(clipHighwayReference(line, a, b), expected);
  assert.deepEqual(clipHighwayReference(line, b, a), [...expected].reverse());
  assert.deepEqual(line, [p(0), p(1), p(1, 1), p(2, 1)]);
});
test("rejects a pin 11m away instead of picking another carriageway or creating a connector", () => {
  assert.equal(clipHighwayReference(line, p(0.5, 0.1), p(1.5, 1)), null);
  assert.deepEqual(clipHighwayReference(line, p(0.5, 0.01), p(1.5, 1)), [p(0.5), line[1], line[2], p(1.5, 1)]);
});
test("rejects crossing ambiguity and degenerate or invalid input", () => {
  assert.equal(clipHighwayReference([p(0, 0), p(2, 2), p(0, 2), p(2, 0)], p(1, 1), p(2, 0)), null);
  assert.equal(clipHighwayReference(line, line[1], line[1]), null);
  assert.equal(clipHighwayReference([p(0), [Infinity, 7]], p(0), p(1)), null);
});
