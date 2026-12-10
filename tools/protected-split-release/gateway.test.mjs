import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const stage = process.env.SPLIT_RELEASE_ASSEMBLY;
assert.ok(stage, "assemble the pinned package before verification");
const { createSplitHostGateway } = await import(pathToFileURL(resolve(stage, "host/split-host-gateway.mjs")).href);
const origin = "https://owner-release-fixture.invalid";
const draftId = "D2-6caf7d42-d539-4ad6-a98a-f8d858a96b68";
const http = () => new Request(origin + "/api/owner/split-drafts", {
  method: "POST",
  headers: { Origin: origin, "Sec-Fetch-Site": "same-origin", "x-hdms-owner-request": "1", "Content-Type": "application/json" },
  body: JSON.stringify({ action: "readDraft", detourId: draftId }),
});

test("pinned host broker preserves both side revision counters and never sends raw photo data", async () => {
  let directionRevisions = { ab: 0, ba: 3, internal: 6 };
  const token = "f".repeat(32);
  let calls = 0;
  const record = {
    detourId: draftId, revision: 4, shared: { name: "synthetic", mode: "TWO_WAY", status: "DRAFT", privateNote: "private" }, ownerHash: "private",
    details: { ba: { start: { coord: [101, 6], hasPhoto: true, photoPath: "private" }, end: { coord: [102, 7] }, line: [[101, 6], [102, 7]] } },
  };
  const verifyOwnerSession = async () => ({ subject: "fixture-owner" });
  const options = {
    origin, verifyOwnerSession,
    async sendSigned() { calls++; return { status: 200, data: { ...record, directionRevisions } }; },
    readPrivatePhoto: async () => undefined, media: {
      async issue(binding) { assert.equal(binding.subject, "fixture-owner"); assert.equal(binding.revision, 4); return token; },
      async read() { return null; },
    },
  };
  assert.equal((await createSplitHostGateway(options)(http())).status, 503);
  assert.equal((await createSplitHostGateway({ ...options, enabled: true, verifyOwnerSession: async () => null })(http())).status, 401);
  assert.equal(calls, 0);
  const ready = createSplitHostGateway({ ...options, enabled: true });
  const response = await ready(http());
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.doesNotMatch(text, /private|photoPath|ownerHash|internal/);
  const body = JSON.parse(text);
  assert.deepEqual(body.directionRevisions, { ab: 0, ba: 3 });
  assert.equal(body.details.ba.start.url, "/api/owner/split-media/" + token);
  directionRevisions = { ab: 0, ba: "3", internal: 6 };
  assert.equal((await ready(http())).status, 503);
});
