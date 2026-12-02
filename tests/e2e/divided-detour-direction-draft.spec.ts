import { expect, test } from "@playwright/test";
import { exportDividedDirectionDraft, importDividedDirectionDraft } from "../../components/admin/tabs/DividedDetourLocalEditor";
import type { DividedDetourDirectionDraft } from "../../components/admin/tabs/divided-detour-direction-draft";

const outbound: DividedDetourDirectionDraft = {
  start: [101.2, 6.8], end: [101.3, 6.9], line: [[101.2, 6.8], [101.25, 6.85], [101.3, 6.9]],
  endpoints: {
    start: { url: "https://example.test/ab-start.png", caption: "A ขาไป" },
    end: { url: "https://example.test/ab-end.png", caption: "B ขาไป" },
  },
};

const inbound: DividedDetourDirectionDraft = {
  start: [101.32, 6.92], end: [101.22, 6.82], line: [[101.32, 6.92], [101.28, 6.86], [101.22, 6.82]],
  endpoints: {
    start: { url: "https://example.test/ba-start.png", caption: "B ขากลับ" },
    end: { url: "https://example.test/ba-end.png", caption: "A ขากลับ" },
  },
};

test("each persisted direction round-trips only its own complete travel-order geometry and photo slots", () => {
  const ab = importDividedDirectionDraft(outbound);
  const ba = importDividedDirectionDraft(inbound);
  expect(ab.start).toBe("6.8, 101.2");
  expect(ba.start).toBe("6.92, 101.32");
  const file = new File(["fixture"], "replacement-ba-start.png", { type: "image/png" });
  ba.endpoints = { ...ba.endpoints, start: { photo: file, note: "แก้เฉพาะต้นทาง B" }, end: { note: "ลบรูปปลายทาง A" } };
  expect(exportDividedDirectionDraft(ab)).toEqual(outbound);
  const saved = exportDividedDirectionDraft(ba);
  expect(saved?.line).toEqual(inbound.line);
  expect(saved?.endpoints.start).toEqual({ file, caption: "แก้เฉพาะต้นทาง B" });
  expect(saved?.endpoints.end).toEqual({ caption: "ลบรูปปลายทาง A" });
  expect(inbound.endpoints.end?.url).toBe("https://example.test/ba-end.png");
});

test("persistent direction rejects implicit, coincident or mismatched route endpoints", () => {
  const local = importDividedDirectionDraft(outbound);
  expect(exportDividedDirectionDraft({ ...local, path: "" })).toBeNull();
  expect(exportDividedDirectionDraft({ ...local, start: local.end })).toBeNull();
  expect(exportDividedDirectionDraft({ ...local, start: "6.81, 101.2" })).toBeNull();
  expect(exportDividedDirectionDraft({ ...local, path: "6.8, 101.2\n6.9, 101.3" })?.line).toEqual([outbound.start, outbound.end]);
});

test("persisted invalid/untrusted photo URL is not copied into the editor or written back", () => {
  const local = importDividedDirectionDraft({
    ...outbound, endpoints: { start: { url: "javascript:alert(1)", caption: "คำบรรยายเดิม" } },
  });
  expect(local.endpoints?.start?.url).toBeUndefined();
  expect(exportDividedDirectionDraft(local)?.endpoints.start).toEqual({ caption: "คำบรรยายเดิม" });
});
