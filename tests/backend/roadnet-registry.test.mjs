import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatRegistryKmPost,
  parseRegistryKmPost,
  registryRangesOverlap,
  registryRangeWithinSection,
  searchRegistryRoutes,
  selectRegistrySection,
} from "../../lib/roadnet-registry.ts";

const sections = [
  { sectionCode: "0302", sectionName: "ช่วงสมมติหนึ่ง", kmStartM: 0, kmEndM: 400 },
  { sectionCode: "0303", sectionName: "ช่วงสมมติสอง", kmStartM: 400, kmEndM: 1400 },
];
const routes = [
  { ownerCode: "fixture-doh", routeCode: "0043", officialName: "ทางทดสอบ ก", sections },
  { ownerCode: "fixture-rural", routeCode: "0043", officialName: "ทางทดสอบ ข", sections: [sections[0]] },
];

test("route lookup keeps canonical codes and filters by the exact owner", () => {
  for (const query of ["43", "0043", "ทางทดสอบ ก", ""]) {
    assert.deepEqual(searchRegistryRoutes(routes, "fixture-doh", query), [routes[0]]);
  }
  assert.deepEqual(searchRegistryRoutes(routes, "fixture-rural", "43"), [routes[1]]);
  assert.deepEqual(searchRegistryRoutes(routes, "unknown", "43"), []);
  assert.deepEqual(searchRegistryRoutes(routes, "fixture-doh", "430"), []);
});

test("section selection requires the exact canonical pair and refuses duplicates", () => {
  assert.equal(selectRegistrySection(routes, "fixture-doh", "0043", "0302"), sections[0]);
  assert.equal(selectRegistrySection(routes, "fixture-doh", "43", "0302"), null);
  assert.equal(selectRegistrySection(routes, "fixture-doh", "0043", "302"), null);
  assert.equal(selectRegistrySection(routes, "fixture-rural", "0043", "0303"), null);
  assert.equal(selectRegistrySection([...routes, routes[0]], "fixture-doh", "0043", "0302"), null);
  assert.equal(selectRegistrySection([{...routes[0],sections:[sections[0], sections[0]]}], "fixture-doh", "0043", "0302"), null);
});

test("explicit kilometer posts preserve zero and never guess raw numeric units", () => {
  for (const [post, meters] of [["0+000", 0], ["0+400", 400], ["94+952", 94952]]) {
    assert.equal(parseRegistryKmPost(post), meters);
    assert.equal(formatRegistryKmPost(meters), post);
  }
  for (const post of ["", "-1+100", "94+1000", "94952", "94.952", "0x1", "1+2", "9007199254740991+000"]) {
    assert.equal(parseRegistryKmPost(post), null);
  }
  for (const meters of [-1, NaN, 0.8, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(formatRegistryKmPost(meters), null);
  }
});

test("half-open matching does not count shared section endpoints twice", () => {
  const [a,b] = sections;
  const span = { kmStartM: 399, kmEndM: 401 };
  assert.equal(registryRangesOverlap(a,b), false);
  assert.equal(registryRangesOverlap(a,span), true);
  assert.equal(registryRangesOverlap(span,b), true);
  assert.equal(registryRangeWithinSection(span,a), false);
  assert.equal(registryRangeWithinSection(span,b), false);
  assert.equal(registryRangeWithinSection({kmStartM: 0, kmEndM:400},a), true);
  assert.equal(registryRangeWithinSection({kmStartM:400, kmEndM:401},b), true);
  for (const invalid of [{kmStartM:-1,kmEndM:20},{kmStartM:400,kmEndM:400},{kmStartM:500,kmEndM:400},{kmStartM:1.1,kmEndM:40}]) {
    assert.equal(registryRangesOverlap(a,invalid), false);
    assert.equal(registryRangeWithinSection(invalid,a), false);
  }
});
