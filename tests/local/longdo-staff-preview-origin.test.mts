import assert from "node:assert/strict";
import { canUseConfiguredLongdoPreview as gate } from "../../lib/longdo-staff-preview-origin.ts";

const host = "https://staff-preview.example.test";
const key = "fixture-only-not-a-key";
assert.equal(gate("1", host, host, key), true);
const denied = [
  [undefined, host, host, key], ["1", host, undefined, key], ["1", host, host, undefined],
  ["1", "https://another.example.test", host, key], ["1", host + ":444", host, key],
  ["1", host, host + "/", key], ["1", host, host + "/admin", key], ["1", host, host, "invalid key"],
  ...["invalid", "http://qa.example.test", "https://localhost", "https://sub.localhost",
    "https://localhost.", "https://127.0.0.2", "https://[::1]", "https://github.io",
    "https://feekuy96-a11y.github.io", "https://feekuy96-a11y.github.io.",
    "https://user:password@qa.example.test"].map(origin => ["1", origin, origin, key]),
];
for (const [flag, origin, configured, browserKey] of denied) assert.equal(gate(flag, origin!, configured, browserKey), false);
console.log(1 + denied.length, "configured-origin cases passed");
