import { calculateGeoBearing, haversineDistanceKm } from "./gis/geo-math";
import { isDetourDirectionAllowed, type DetourDirection } from "./detour-presentation";
import type { DetourRoute } from "@/db/default-data";

type Point = [number, number];
type Bend = { point: Point; angle: number; distance: number; side: "ซ้าย" | "ขวา" };

function readLine(raw: unknown): Point[] {
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(raw) || raw.length > 20_000) return [];
  const line: Point[] = [];
  for (const point of raw) {
    if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite) ||
      Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90 || (point[0] === 0 && point[1] === 0)) return [];
    const previous = line.at(-1);
    if (!previous || previous[0] !== point[0] || previous[1] !== point[1]) line.push([point[0], point[1]]);
  }
  return line.length >= 2 ? line : [];
}

export function calculateDetourBends(line: readonly Point[]): Bend[] {
  const distances = [0];
  for (let i = 1; i < line.length; i++) distances.push(distances[i - 1] + haversineDistanceKm(line[i - 1], line[i]) * 1000);
  const sample = (i: number, side: -1 | 1): Point | undefined => {
    const distance = distances[i] + side * 20;
    if (distance < 0 || distance > distances[distances.length - 1]) return;
    let lo = 1, hi = distances.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (distances[mid] < distance) lo = mid + 1;
      else hi = mid;
    }
    const j = lo, k = j - 1;
    const t = (distance - distances[k]) / (distances[j] - distances[k]);
    return [line[k][0] + t * (line[j][0] - line[k][0]), line[k][1] + t * (line[j][1] - line[k][1])];
  };
  const candidates: Bend[] = [];
  for (let i = 1; i + 1 < line.length; i++) {
    const point = line[i], before = sample(i, -1), after = sample(i, 1);
    if (!before || !after || haversineDistanceKm(before, point) < .017 || haversineDistanceKm(point, after) < .017) continue;
    const shift = (calculateGeoBearing(point, after) - calculateGeoBearing(before, point) + 540) % 360 - 180;
    const angle = Math.abs(shift);
    if (angle >= 50 && angle <= 130) candidates.push({ point, angle, distance: distances[i], side: shift < 0 ? "ซ้าย" : "ขวา" });
  }
  const selected: Bend[] = [];
  for (const bend of candidates.sort((a, b) => b.angle - a.angle)) {
    if (!selected.some(other => Math.abs(other.distance - bend.distance) < 35)) selected.push(bend);
  }
  return selected.sort((a, b) => a.distance - b.distance);
}

export function publicDetourBendLines(routes: readonly (DetourRoute & { deleted_at?: string | null })[]) {
  return routes.filter(route => route.is_active === true && !route.deleted_at).flatMap(route =>
    (["FORWARD", "REVERSE"] as const).flatMap((direction: DetourDirection) => {
      if (!isDetourDirectionAllowed(route.direction_mode, direction)) return [];
      const line = readLine(direction === "FORWARD" ? route.coordinates_json : route.reverse_coordinates_json);
      return line.length ? [{ id: route.id, name: route.route_name, direction, line, bends: calculateDetourBends(line) }] : [];
    }),
  );
}
