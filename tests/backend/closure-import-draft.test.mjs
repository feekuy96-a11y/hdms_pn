import assert from "node:assert/strict";
import test from "node:test";
import { closureImportDraft } from "../../supabase/functions/hdms-api/closure-import-draft.ts";

const eventId = "E-closure-test";
const draft = () => ({
  version: 1, eventId, roadMode: "MAP_AB", direction: "BOTH",
  route: "42", section: "ทดสอบ", begins: "2026-12-04T10:00", reason: "ปิดทางทดสอบ",
  note: "", savedAt: "2026-12-04T03:00:00Z", detourIds: [],
  a: { position: [101.2, 6.8], km: "12+500", area: "ปัตตานี", landmark: "A", photo: "" },
  b: { position: [101.201, 6.801], km: "13+000", area: "ปัตตานี", landmark: "B", photo: "" },
  line: [[101.2, 6.8], [101.2005, 6.8005], [101.201, 6.801]],
});

test("accepts a bounded two-way draft and strips unrelated fields", () => {
  const input = {
    ...draft(),
    published_at: "2026-12-04",
    a: { ...draft().a, extra: "drop" },
  };
  const result = closureImportDraft(input, eventId);
  assert.equal(result?.direction, "BOTH");
  assert.deepEqual(result?.line, input.line);
  assert.equal("published_at" in result, false);
  assert.equal("extra" in result.a, false);
});

test("rejects reversed or invalid KM, missing A-B geometry, changed direction, and oversized photo", () => {
  const exact320kPhoto = `data:image/jpeg;base64,${"A".repeat(320000 - "data:image/jpeg;base64,".length)}`;
  for (const change of [
    { b: { ...draft().b, km: "12+499" } },
    { a: { ...draft().a, km: "12+50" } },
    { line: [[101.2, 6.8], [101.4, 6.9]] },
    { direction: "A_TO_B" },
    { eventId: "another" },
    { a: { ...draft().a, photo: exact320kPhoto } },
  ]) assert.equal(closureImportDraft({ ...draft(), ...change }, eventId), null);
});
