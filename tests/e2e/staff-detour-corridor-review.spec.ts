import { expect, test } from "@playwright/test";
import { compareStaffDetourCorridor } from "../../lib/detour-longdo-review";

type Point = [number, number];
const a: Point = [101.300, 6.8];
const b: Point = [101.320, 6.8];
const x: Point = [101.302, 6.81];
const y: Point = [101.318, 6.81];
const saved = [a, x, y, b];

test("same endpoints and vertices do not hide a different corridor", () => {
  expect(compareStaffDetourCorridor(saved, [[a, x], [x, y, b]])).toEqual({
    providerOffsetMeters: 0, savedOffsetMeters: 0,
  });
  expect(compareStaffDetourCorridor(saved, [[a, y], [y, x, b]])).toEqual({
    providerOffsetMeters: 556, savedOffsetMeters: 431,
  });
});

test("does not join separate steps through an unobserved gap", () => {
  const mid: Point = [101.310, 6.81];
  expect(compareStaffDetourCorridor([x, y], [[x, [101.303, 6.81]], [[101.317, 6.81], y]]))
    .toMatchObject({ providerOffsetMeters: 0, savedOffsetMeters: 773 });
  expect(compareStaffDetourCorridor([x, mid, y], [[x, mid], [mid, y]]))
    .toEqual({ providerOffsetMeters: 0, savedOffsetMeters: 0 });
});

test("missing recorded direction and invalid or oversized provider results stay unknown", () => {
  expect(compareStaffDetourCorridor(null, [saved])).toBeNull();
  expect(compareStaffDetourCorridor(saved, [])).toBeNull();
  expect(compareStaffDetourCorridor(saved, [[a, [999, 6.81]]])).toBeNull();
  expect(compareStaffDetourCorridor(saved, Array.from({ length: 501 }, () => saved))).toBeNull();
});
