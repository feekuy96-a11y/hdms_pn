export type StaffRoutePoint = [number, number];
export type StaffDirectionMode = "TWO_WAY" | "FORWARD_ONLY" | "REVERSE_ONLY";
export type StaffDirection = "FORWARD" | "REVERSE";
export type StaffAlternative = { id: number; line: StaffRoutePoint[][] };
const MAX_OPTIONS = 3;
const MAX_FEATURES = 500;
const MAX_POINTS = 20_000;

function point(value: unknown): value is StaffRoutePoint {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === "number" &&
    typeof value[1] === "number" && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 85 &&
    (value[0] !== 0 || value[1] !== 0);
}

function meters(a: StaffRoutePoint, b: StaffRoutePoint) {
  const lat = (a[1] + b[1]) * Math.PI / 360;
  return Math.hypot((a[0] - b[0]) * Math.cos(lat), a[1] - b[1]) * 111_195;
}

export function isStaffDraftLine(line: StaffRoutePoint[]): boolean {
  return line.length >= 2 && line.length <= MAX_POINTS && line.every(point) && meters(line[0], line[line.length - 1]) >= 5;
}

export function staffDraftForDirection(
  forward: StaffRoutePoint[], reverse: StaffRoutePoint[], mode: StaffDirectionMode,
  direction: StaffDirection, sharedTwoWay: boolean,
): StaffRoutePoint[] {
  if (direction === "FORWARD") return mode === "REVERSE_ONLY" ? [] : forward;
  if (mode === "FORWARD_ONLY") return [];
  if (reverse.length) return reverse;
  // This is only the independent request's input and the draft reference on
  // the comparison map. It can never be used as a Longdo result.
  return mode === "TWO_WAY" && sharedTwoWay && isStaffDraftLine(forward) ? forward.slice().reverse() : [];
}

export function parseStaffAlternatives(data: unknown, draft: StaffRoutePoint[]): StaffAlternative[] {
  if (!isStaffDraftLine(draft)) return [];
  const options = Array.isArray(data) ? data.slice(0, MAX_OPTIONS) : [data];
  const seen = new Set<string>();
  return options.flatMap((option, index) => {
    if (!option || option.type !== "FeatureCollection" || !Array.isArray(option.features) ||
        !option.features.length || option.features.length > MAX_FEATURES) return [];
    const line: StaffRoutePoint[][] = [];
    let count = 0;
    for (const feature of option.features) {
      const coords: unknown = feature?.geometry?.coordinates;
      if (feature?.type !== "Feature" || feature.geometry?.type !== "LineString" ||
          !Array.isArray(coords) || coords.length < 2 || (count += coords.length) > MAX_POINTS ||
          !coords.every(point) || !coords.some(pt => meters(pt, coords[0]) > 0)) return [];
      const prior = line.at(-1)?.at(-1);
      if (prior && meters(prior, coords[0]) > 2) return [];
      line.push(coords);
    }
    // Never auto-reverse a wrong direction, move a form endpoint, or bridge a gap.
    if (meters(line[0][0], draft[0]) > 35 || meters(line.at(-1)!.at(-1)!, draft.at(-1)!) > 35) return [];
    const fingerprint = JSON.stringify(line);
    if (seen.has(fingerprint)) return [];
    seen.add(fingerprint);
    return [{ id: index + 1, line }];
  });
}

export async function fetchStaffAlternatives(
  draft: StaffRoutePoint[],
  key: string,
  signal: AbortSignal,
  fetchImpl = fetch
) {
  if (!isStaffDraftLine(draft) || !/^[a-zA-Z0-9_-]{12,128}$/.test(key)) throw Error("invalid preview request");
  const [flon, flat] = draft[0];
  const [tlon, tlat] = draft[draft.length - 1];
  const params = new URLSearchParams({
    flon: String(flon), flat: String(flat), tlon: String(tlon), tlat: String(tlat),
    mode: "t", type: "1", maxresult: String(MAX_OPTIONS), locale: "th", key,
  });
  const response = await fetchImpl(`https://api.longdo.com/RouteService/geojson/route?${params}`, {
    signal, cache: "no-store", credentials: "omit", redirect: "error",
  });
  if (!response.ok) throw Error("routing unavailable");
  return parseStaffAlternatives(await response.json(), draft);
}

export function shouldShowStaffFixture(flag: string | undefined, hostname: string) {
  return flag === "1" && ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}

export function staffFixtureAlternatives(draft: StaffRoutePoint[]): StaffAlternative[] {
  if (!isStaffDraftLine(draft)) return [];
  const a = draft[0], b = draft.at(-1)!;
  return [.1, -.18, .34].map((bend, i) => ({
    id: i + 1,
    line: [[a, [(a[0] + b[0]) / 2 - (b[1] - a[1]) * bend, (a[1] + b[1]) / 2 + (b[0] - a[0]) * bend], b]],
  }));
}
