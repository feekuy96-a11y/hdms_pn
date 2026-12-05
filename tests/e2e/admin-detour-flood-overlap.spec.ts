import { expect, test } from "@playwright/test";
import { detectClosedRoadConflicts, detectPassabilityFloodWarnings } from "../../lib/gis/conflict-detection";

const route: [number, number][] = [[101.4, 6.8], [101.41, 6.8]];
const flood = (from: number, to: number, lat = 6.8001, status = "CLOSED") => ({
  id: "fixture", route_no: "1", section_name: "fixture", km_start: "0", km_end: "1",
  is_active: true, traffic_status: status,
  coordinates_json: [[from, lat], [to, lat]] as [number, number][],
});

test("admin detects a short flood alongside either direction, without changing legacy callers", () => {
  const short = flood(101.408, 101.4082);
  expect(detectClosedRoadConflicts(route, [short])).toHaveLength(0);
  expect(detectClosedRoadConflicts(route, [short], "FORWARD", undefined, "admin")).toEqual([
    expect.objectContaining({ floodId: "fixture", direction: "FORWARD" }),
  ]);
  expect(detectClosedRoadConflicts([...route].reverse(), [short], "REVERSE", undefined, "admin")).toEqual([
    expect.objectContaining({ floodId: "fixture", direction: "REVERSE" }),
  ]);
});

test("admin preserves the access-point exemption, tolerance, and warning severity", () => {
  expect(detectClosedRoadConflicts(route, [flood(101.4098, 101.4099)], "FORWARD", undefined, "admin")).toHaveLength(0);
  expect(detectClosedRoadConflicts(route, [flood(101.408, 101.4082, 6.8004)], "FORWARD", undefined, "admin")).toHaveLength(0);
  const warning = flood(101.408, 101.4082, 6.8001, "WARNING");
  expect(detectClosedRoadConflicts(route, [warning], "FORWARD", undefined, "admin")).toHaveLength(0);
  expect(detectPassabilityFloodWarnings(route, [warning], "FORWARD", undefined, "admin")).toHaveLength(1);
});

test("ordinary crossing is still detected", () => {
  const crossing = { ...flood(101.405, 101.405), coordinates_json: [[101.405, 6.7999], [101.405, 6.8001]] as [number, number][] };
  expect(detectClosedRoadConflicts(route, [crossing])).toHaveLength(1);
  expect(detectClosedRoadConflicts(route, [crossing], "FORWARD", undefined, "admin")).toHaveLength(1);
});
