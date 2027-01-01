import { expect, test } from "@playwright/test";
import { readClosureNotices, readStaffClosureSnapshot } from "../../lib/public-closure-notices";

const now = Date.parse("2026-12-06T02:25:00Z");
const notice = {
  id: "mock-closure", route_label: "ทล.42", start_label: "A", end_label: "B",
  direction: "BOTH", notice: "", line: [[101, 6], [101.1, 6]],
  published_at: "2026-12-06T01:00:00Z", expires_at: "2026-12-06T03:00:00Z",
};

test("separates an empty result from an unavailable feed", () => {
  expect(readStaffClosureSnapshot([], now)).toEqual({ state: "received", notices: [] });
  expect(readStaffClosureSnapshot(null, now)).toEqual({ state: "unavailable", notices: [] });
  expect(readStaffClosureSnapshot({ error: "unavailable" }, now).state).toBe("unavailable");
});

test("reports capped data as incomplete and preserves any known active notices", () => {
  const expired = { ...notice, expires_at: "2026-12-06T02:00:00Z" };
  expect(readStaffClosureSnapshot(Array(100).fill(expired), now)).toEqual({ state: "incomplete", notices: [] });
  expect(readStaffClosureSnapshot([notice, ...Array(99).fill(expired)], now))
    .toEqual({ state: "incomplete", notices: [notice] });
  expect(readStaffClosureSnapshot(Array.from({ length: 99 }, (_, i) => ({ ...notice, id: String(i) })), now).state)
    .toBe("received");
});

test("malformed rows cannot silently turn a staff snapshot into clearance", () => {
  const raw = [notice, { ...notice, line: [[999, 6], [101.1, 6]] }];
  expect(readStaffClosureSnapshot(raw, now)).toEqual({ state: "incomplete", notices: [notice] });
  expect(readClosureNotices(raw, now)).toEqual([notice]);
});
