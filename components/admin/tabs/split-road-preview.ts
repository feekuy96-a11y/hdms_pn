import { haversineMeters, type LonLat } from "@/lib/line-edit";

// The stored-road resolver can snap up to 250 m away. Do not draw long hitch
// segments here: keep the user's pins and ask them to check the road instead.
const MAX_PIN_GAP_METERS = 25;

export function buildStoredRoadPreview(start: LonLat, end: LonLat, result: unknown): LonLat[] {
  if (!Array.isArray(result) || result.length < 2 || result.length > 300 ||
      !result.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
        Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)) return [];
  const road = result as LonLat[];
  const gapA = haversineMeters(start, road[0]), gapB = haversineMeters(end, road[road.length - 1]);
  if (gapA > MAX_PIN_GAP_METERS || gapB > MAX_PIN_GAP_METERS ||
      gapA + gapB > haversineMeters(start, road[road.length - 1]) + haversineMeters(end, road[0])) return [];
  const line: LonLat[] = [start, ...road.map(([x, y]): LonLat => [Number(x.toFixed(9)), Number(y.toFixed(9))]), end];
  const clean = line.filter(([x, y], i) => i === 0 || x !== line[i - 1][0] || y !== line[i - 1][1]);
  return clean.length > 300 || clean.length < 2 ? [] : clean;
}
