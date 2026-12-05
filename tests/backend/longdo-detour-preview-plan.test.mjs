import assert from "node:assert/strict";
import { test } from "node:test";
import { collectLongdoDetourPreviews, matchesLongdoDetourPreview, planLongdoDetourPreview } from "../../lib/longdo-detour-preview-plan.mjs";

const a = [101.489036, 6.852032], b = [101.451627, 6.781709];
const revStart = [101.451628, 6.781700], revEnd = [101.489038, 6.852050];
const input = { routeId: "synthetic-detour", geometryRevision: 3, directionMode: "TWO_WAY",
  layout: "SHARED", forwardPins: [a, b] };

test("build independent A→B and B→A requests when a shared two-way road has only its canonical pins", () => {
  const [out, back] = planLongdoDetourPreview(input);
  assert.deepEqual(out, { routeId: input.routeId, geometryRevision: 3, direction: "FORWARD", from: a, to: b });
  assert.deepEqual(back, { routeId: input.routeId, geometryRevision: 3, direction: "REVERSE", from: b, to: a });
  assert.notEqual(out.from, a);
  assert.notEqual(back.to, out.from);
});

test("divided roads use only the pins explicitly saved for each direction", () => {
  const divided = { ...input, layout: "DIVIDED" };
  assert.deepEqual(planLongdoDetourPreview(divided).map(x => x.direction), ["FORWARD"]);
  const [, back] = planLongdoDetourPreview({ ...divided, reversePins: [revStart, revEnd] });
  assert.deepEqual([back.from, back.to], [revStart, revEnd]);
});

test("do not calculate an inactive direction", () => {
  assert.deepEqual(planLongdoDetourPreview({ ...input, directionMode: "FORWARD_ONLY" }).map(x => x.direction), ["FORWARD"]);
  assert.deepEqual(planLongdoDetourPreview({ ...input, directionMode: "REVERSE_ONLY" }).map(x => x.direction), ["REVERSE"]);
});

test("missing ID, stale revision shape, missing shared points and malformed explicit reverse fail closed", () => {
  assert.deepEqual(planLongdoDetourPreview({ ...input, routeId: "" }), []);
  assert.deepEqual(planLongdoDetourPreview({ ...input, geometryRevision: 0 }), []);
  assert.deepEqual(planLongdoDetourPreview({ ...input, directionMode: null }), []);
  assert.deepEqual(planLongdoDetourPreview({ ...input, forwardPins: [a, a] }), []);
  assert.deepEqual(planLongdoDetourPreview({ ...input, forwardPins: [[6.85, 101.48], b] }), []);
  assert.deepEqual(planLongdoDetourPreview({ ...input, reversePins: [[0, 0], b] }).map(x => x.direction), ["FORWARD"]);
});

test("do not consume a preview that belongs to another provider, revision, path or direction", () => {
  const [out, back] = planLongdoDetourPreview(input);
  const reply = { ...out, source: "LONGDO" };
  assert.equal(matchesLongdoDetourPreview(out, reply), true);
  for (const patch of [{ source: "HDMS" }, { geometryRevision: 4 }, { routeId: "other" }, { to: revEnd }]) {
    assert.equal(matchesLongdoDetourPreview(out, { ...reply, ...patch }), false);
  }
  assert.equal(matchesLongdoDetourPreview(back, reply), false);
});

test("request both directions separately and never substitute outbound when inbound fails", async () => {
  const jobs = [];
  const onlyForward = await collectLongdoDetourPreviews(input, async (job) => {
    jobs.push(job);
    if (job.direction === "REVERSE") throw Error("no confirmed reverse result");
    return { ...job, source: "LONGDO", turns: ["left from A"] };
  });
  assert.deepEqual(jobs.map(({ direction, from, to }) => [direction, from, to]), [
    ["FORWARD", a, b], ["REVERSE", b, a],
  ]);
  assert.deepEqual(onlyForward.map(({ direction, turns }) => [direction, turns]), [["FORWARD", ["left from A"]]]);
});
