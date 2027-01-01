import { test } from "node:test";
import assert from "node:assert/strict";
import { registryChip, registryRoadCode, matchRegistryIndex, registrySuggestions } from "../lib/admin-registry-smart-filter.ts";

const chip = (field, value, label = value) => registryChip(field, value, label);
const row = {
  facets: {
    road: [chip("road", "ทล.๔๒")],
    name: [chip("name", "ชื่อถนน")],
    district: [chip("district", "เมือง")],
    event: [chip("event", "EV-A", "ชื่อเหตุการณ์")],
  },
  search: ["ทล.42", "ชื่อถนน", "เมือง", "ชื่อเหตุการณ์"],
};
test("OR within facet, AND across facets and text, Thai digits normalized", () => {
  const selected = [chip("road", "ทล.43"), chip("road", "ทล.42"), chip("district", "เมือง")];
  assert.equal(matchRegistryIndex(row, selected, "๔๒"), true);
  assert.equal(matchRegistryIndex(row, selected, "ไม่มี"), false);
  assert.equal(matchRegistryIndex(row, [...selected, chip("event", "EV-B")], ""), false);
  assert.equal(matchRegistryIndex(row, selected.filter(c => c.field !== "district"), " "), true);
  assert.equal(matchRegistryIndex(row, selected.filter(c => c.value !== "ทล.42"), ""), false);
});
test("missing/stale IDs never broaden and equal labels retain distinct identity", () => {
  const other = {...row, facets:{...row.facets,event:[chip("event","EV-B","ชื่อเหตุการณ์")]}};
  assert.equal(matchRegistryIndex(other,[chip("event","EV-A")],""),false);
  assert.equal(matchRegistryIndex(row,[chip("event","EV-A")],"ชื่อเหตุการณ์"),true);
  assert.equal(registrySuggestions([row, other, row], "ชื่อเหตุการณ์").filter(c => c.field === "event").length, 2);
  assert.equal(registryChip("district", " "), null);
  assert.equal(matchRegistryIndex({...row, facets:{...row.facets,district:[]}},[chip("district","เมือง")],""),false);
  assert.equal(registrySuggestions([row],"ชื่อเหตุการณ์",[chip("event","EV-A")]).length,0);
});
test("road identity preserves meaningful prefixes and leading zeros", () => {
  assert.equal(registryRoadCode("ทล. ๐๐๔๒"), "ทล.0042");
  assert.notEqual(registryRoadCode("ปน.42"), registryRoadCode("ทล.42"));
  assert.notEqual(registryRoadCode("0042"), registryRoadCode("42"));
  assert.equal(matchRegistryIndex(row,[chip("road","ปน.42")],""),false);
});
