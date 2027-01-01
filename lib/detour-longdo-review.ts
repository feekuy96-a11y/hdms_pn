import type { DetourRoute } from "@/db/default-data";
import { isDetourDirectionAllowed, type DetourDirection } from "@/lib/detour-presentation";

type Point = [number, number];
type Segment = { points: Point[]; turn: number | null; name: string };

const MAX_POINTS = 20_000;
const MAX_FEATURES = 500;
const MAX_SAMPLES = 100;
const ROUTE_ENDPOINT = "https://api.longdo.com/RouteService/geojson/route";

function isPoint(value: unknown): value is Point {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [lon, lat] = value;
  return typeof lon === "number" && typeof lat === "number" &&
    Math.abs(lon) <= 180 && Math.abs(lat) <= 85 && (lon !== 0 || lat !== 0);
}

function readLine(value: unknown): Point[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_POINTS ||
    !value.every(isPoint)) return null;
  return value.some(([lon, lat]) => lon !== value[0][0] || lat !== value[0][1]) ? value : null;
}

export function isConfiguredDetourComparisonKey(key: string | undefined): key is string {
  return typeof key === "string" && /^[a-zA-Z0-9_-]{12,128}$/.test(key);
}

const SESSION_LIMIT = 6;
const COOLDOWN_MS = 5_000;

/** In-page UX/quota protection, not a security limit. Enforce origin and quota at the provider. */
export function createDetourComparisonLimiter() {
  let last = -Infinity;
  let count = 0;
  return (now = Date.now()): "cooldown" | "limit" | null => {
    if (count >= SESSION_LIMIT) return "limit";
    if (now < last + COOLDOWN_MS) return "cooldown";
    last = now;
    count++;
    return null;
  };
}

export function readSavedDetourReviewLine(detour: DetourRoute, direction: DetourDirection): Point[] | null {
  if (detour.is_active !== true || !isDetourDirectionAllowed(detour.direction_mode, direction)) return null;
  // Never present a reversed copy as recorded B→A geometry. The public map may
  // render a fallback, but neither that fallback nor disabled geometry is sent externally.
  const saved = direction === "FORWARD" ? detour.coordinates_json : detour.reverse_coordinates_json;
  try {
    return readLine(typeof saved === "string" ? JSON.parse(saved) : saved);
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : null;
}

function parseSegments(value: unknown): Segment[] {
  const first = Array.isArray(value) ? record(value[0]) : null;
  const features = first?.features;
  if (first?.type !== "FeatureCollection" || !Array.isArray(features) ||
    !features.length || features.length > MAX_FEATURES) throw new Error("invalid result");
  let pointsRead = 0;
  return features.map((entry) => {
    const feature = record(entry);
    const geometry = record(feature?.geometry);
    const points = readLine(geometry?.coordinates);
    if (feature?.type !== "Feature" || geometry?.type !== "LineString" || !points ||
      (pointsRead += points.length) > MAX_POINTS) throw new Error("invalid line");
    const props = record(feature.properties);
    return {
      points,
      turn: typeof props?.turn === "number" && Number.isInteger(props.turn) ? props.turn : null,
      name: typeof props?.name === "string" ? props.name.slice(0, 150) : "",
    };
  });
}

function distanceToLines(point: Point, lines: Point[][]): number {
  let nearest = Infinity;
  // Regional equirectangular approximation; review aid, not surveyed distance.
  const xScale = 111_195 * Math.cos(point[1] * Math.PI / 180);
  const yScale = 111_195;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      const x = (a[0] - point[0]) * xScale;
      const y = (a[1] - point[1]) * yScale;
      const dx = (b[0] - a[0]) * xScale;
      const dy = (b[1] - a[1]) * yScale;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, -(x * dx + y * dy) / len2)) : 0;
      nearest = Math.min(nearest, Math.hypot(x + t * dx, y + t * dy));
    }
  }
  return Math.round(nearest);
}

function maxSampledOffset(from: Point[][], to: Point[][]): number {
  const vertices = from.flat();
  let max = 0;
  const samples = Math.min(vertices.length, MAX_SAMPLES);
  for (let i = 0; i < samples; i++) {
    const point = vertices[Math.round(i * (vertices.length - 1) / (samples - 1))];
    max = Math.max(max, distanceToLines(point, to));
  }
  return max;
}

function segmentAwareOffset(from: Point[][], to: Point[][]): number {
  let max = maxSampledOffset(from, to);
  const total = from.reduce((count, line) => count + line.length - 1, 0);
  const samples = Math.min(total, MAX_SAMPLES);
  let sample = 0;
  let segment = 0;
  for (const line of from) {
    for (let i = 1; i < line.length && sample < samples; i++, segment++) {
      if (segment !== Math.floor((sample + 0.5) * total / samples)) continue;
      const [a, b] = [line[i - 1], line[i]];
      max = Math.max(max, distanceToLines([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], to));
      sample++;
    }
  }
  return max;
}

// Approximate review aid for normalized staff alternatives; not a passability check.
export function compareStaffDetourCorridor(saved: unknown, steps: unknown) {
  const line = readLine(saved);
  if (!line || !Array.isArray(steps) || steps.length < 1 || steps.length > MAX_FEATURES) return null;
  const provider: Point[][] = [];
  let points = 0;
  for (const step of steps) {
    const part = readLine(step);
    if (!part || (points += part.length) > MAX_POINTS) return null;
    provider.push(part);
  }
  return {
    providerOffsetMeters: segmentAwareOffset(provider, [line]),
    savedOffsetMeters: segmentAwareOffset([line], provider),
  };
}

export function compareDetourLongdoGeometry(saved: Point[], response: unknown) {
  if (!readLine(saved)) throw new Error("invalid saved line");
  const segments = parseSegments(response);
  const provider = segments.map(({ points }) => points);
  const steps = segments.map(({ points, turn, name }, index) => ({ segment: index + 1, point: points[0], turn, name }));
  const candidates = steps.flatMap(({ turn, ...step }) =>
    turn === null || turn === 5 ? [] : [{ ...step, turn, offsetMeters: distanceToLines(step.point, [saved]) }],
  );
  return {
    providerOffsetMeters: maxSampledOffset(provider, [saved]),
    savedOffsetMeters: maxSampledOffset([saved], provider),
    provider,
    candidates,
    steps,
  };
}

export async function requestDetourLongdoReview(
  saved: Point[], key: string, signal: AbortSignal, fetchImpl: typeof fetch = fetch,
) {
  if (!readLine(saved) || !isConfiguredDetourComparisonKey(key)) throw new Error("review not configured");
  const [flon, flat] = saved[0];
  const [tlon, tlat] = saved[saved.length - 1];
  const params = new URLSearchParams({
    flon: String(flon), flat: String(flat), tlon: String(tlon), tlat: String(tlat),
    mode: "c", type: "1", maxresult: "1", locale: "th", key,
  });
  const response = await fetchImpl(`${ROUTE_ENDPOINT}?${params}`, {
    signal, cache: "no-store", credentials: "omit", redirect: "error",
  });
  if (!response.ok) throw new Error("no review result");
  return compareDetourLongdoGeometry(saved, await response.json());
}
