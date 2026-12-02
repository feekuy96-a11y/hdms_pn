import assert from "node:assert/strict";
import {
  fetchStaffAlternatives, parseStaffAlternatives, shouldShowStaffFixture, staffDraftForDirection, staffFixtureAlternatives, type StaffRoutePoint,
} from "../../lib/longdo-staff-route-options.ts";

const a: StaffRoutePoint = [101.25, 6.81];
const b: StaffRoutePoint = [101.26, 6.82];
const draft: StaffRoutePoint[] = [a, [101.253, 6.813], b];
const reverse = [b, [101.259, 6.813], a] satisfies StaffRoutePoint[];
const saved = JSON.stringify(draft);
const sharedReverse = staffDraftForDirection(draft, [], "TWO_WAY", "REVERSE", true);
assert.deepEqual(sharedReverse, [b, draft[1], a]);
assert.deepEqual(staffDraftForDirection(draft, reverse, "TWO_WAY", "REVERSE", true), reverse);
assert.deepEqual(staffDraftForDirection(draft, [[101.259, 6.813]], "TWO_WAY", "REVERSE", true), [[101.259, 6.813]]);
assert.deepEqual(staffDraftForDirection(draft, [], "TWO_WAY", "REVERSE", false), []);
assert.deepEqual(staffDraftForDirection(draft, [], "REVERSE_ONLY", "REVERSE", true), []);
assert.deepEqual(staffDraftForDirection(draft, reverse, "REVERSE_ONLY", "FORWARD", true), []);
assert.deepEqual(staffDraftForDirection(draft, reverse, "FORWARD_ONLY", "REVERSE", true), []);
assert.deepEqual(staffDraftForDirection(draft, reverse, "FORWARD_ONLY", "FORWARD", true), draft);

const features = (...lines: StaffRoutePoint[][]) => ({
  type: "FeatureCollection", features: lines.map(coordinates => ({ type: "Feature", geometry: { type: "LineString", coordinates } })),
});
const fixture = staffFixtureAlternatives(draft);
assert.equal(fixture.length, 3);
assert.equal(shouldShowStaffFixture("1", "localhost"), true);
assert.equal(shouldShowStaffFixture("1", "feekuy96-a11y.github.io"), false);
assert.equal(shouldShowStaffFixture(undefined, "127.0.0.1"), false);
assert.notDeepEqual(fixture[1].line, fixture[0].line);
assert.equal(JSON.stringify(draft), saved);
const result = parseStaffAlternatives(fixture.map(entry => features(...entry.line)), draft);
assert.deepEqual(result, fixture);
assert.deepEqual(parseStaffAlternatives([features(...fixture[0].line), features(...fixture[0].line)], draft), [fixture[0]]);
assert.deepEqual(parseStaffAlternatives([features([b, a])], draft), []);
assert.deepEqual(parseStaffAlternatives([features([a, [101.253, 6.811]], [[101.254, 6.814], b])], draft), []);
assert.deepEqual(parseStaffAlternatives([features([a, [101.265, 6.825]])], draft), []);
assert.deepEqual(parseStaffAlternatives([features([a, a], [a, b])], draft), []);
assert.deepEqual(parseStaffAlternatives([features([a, [101.2601, 6.8201]])], draft).map(x => x.id), [1]);
assert.deepEqual(parseStaffAlternatives(staffFixtureAlternatives(reverse).map(entry => features(...entry.line)), reverse), staffFixtureAlternatives(reverse));
assert.equal(staffFixtureAlternatives([...draft.slice(0, 1), [101.255, 6.82]]).length, 3);
let sent = 0;
const scoped = new AbortController();
const key = "fixture-key-not-live";
const newReverseOptions = await fetchStaffAlternatives(sharedReverse, key, scoped.signal, async (url, options) => {
  sent++;
  const u = new URL(String(url));
  assert.equal(u.origin + u.pathname, "https://api.longdo.com/RouteService/geojson/route");
  assert.deepEqual(Object.fromEntries(u.searchParams), { flon: "101.26", flat: "6.82", tlon: "101.25", tlat: "6.81", mode: "t", type: "1", maxresult: "3", locale: "th", key });
  assert.deepEqual(options, { signal: scoped.signal, cache: "no-store", credentials: "omit", redirect: "error" });
  return Response.json([features(reverse)]);
});
assert.equal(sent, 1);
assert.deepEqual(newReverseOptions, [{ id: 1, line: [reverse] }]);
assert.notDeepEqual(newReverseOptions[0].line[0], sharedReverse);
assert.equal(JSON.stringify(draft), saved);
console.log("routing alternatives contracts passed; no provider calls");
