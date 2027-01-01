import { expect, test } from "@playwright/test";
import { selectPublishedComparisonRoute } from "../../components/admin/tabs/AdminPublishedDetourComparison";
import type { DetourRoute } from "../../db/default-data";
import { readSavedDetourReviewLine, requestDetourLongdoReview } from "../../lib/detour-longdo-review";

const a: [number, number] = [101.237, 6.86];
const b: [number, number] = [101.279, 6.86];
const r1: [number, number] = [101.277, 6.859];
const r2: [number, number] = [101.236, 6.859];
const published: DetourRoute = {
  id: "published-a", updated_at: "", flood_id_ref: null, route_name: "ทางเลี่ยง",
  description: "internal-like note never sent by transport", coordinates_json: [a, b],
  reverse_coordinates_json: [r1, r2], direction_mode: "TWO_WAY", is_active: true,
  lat_start: a[1], lon_start: a[0], lat_end: b[1], lon_end: b[0],
};

test("only resolves the selected published route and recorded direction", () => {
  expect(selectPublishedComparisonRoute([published], "admin-only-b", "FORWARD")).toBeNull();
  expect(selectPublishedComparisonRoute([{ ...published, is_active: false }], published.id, "FORWARD")).toBeNull();
  expect(selectPublishedComparisonRoute([{ ...published, reverse_coordinates_json: undefined }], published.id, "REVERSE")).toBeNull();
  expect(selectPublishedComparisonRoute([{ ...published, direction_mode: "FORWARD_ONLY" }], published.id, "REVERSE")).toBeNull();
  expect(selectPublishedComparisonRoute([published], published.id, "FORWARD")).toBe(published);
});

test("manual comparison of a recorded reverse uses reverse endpoints only", async () => {
  const entry = selectPublishedComparisonRoute([published], published.id, "REVERSE");
  const line = entry && readSavedDetourReviewLine(entry, "REVERSE");
  expect(line).toEqual([r1, r2]);
  let requests = 0;
  await requestDetourLongdoReview(line!, "mock-public-longdo", new AbortController().signal, async (input) => {
    requests++;
    const url = new URL(String(input));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      flon: String(r1[0]), flat: String(r1[1]), tlon: String(r2[0]), tlat: String(r2[1]),
    });
    expect(url.href).not.toContain(published.id);
    expect(url.href).not.toContain("note");
    return Response.json([{ type: "FeatureCollection", features: [
      { type: "Feature", geometry: { type: "LineString", coordinates: [r1, r2] } },
    ] }]);
  });
  expect(requests).toBe(1);
});
