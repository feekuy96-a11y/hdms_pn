// About a metre in this service area, allowing only normal coordinate rounding.
export function sameAnchor(left: [number, number], right: [number, number]): boolean {
  return Math.abs(left[0] - right[0]) <= 0.00001 &&
    Math.abs(left[1] - right[1]) <= 0.00001;
}

function parseNavigationAnchor(value: string | null): [number, number] | null {
  if (!value || !/^\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*$/.test(value)) return null;
  const [lat, lon] = value.split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= 5 && lat <= 21 && lon >= 97 && lon <= 106 ? [lat, lon] : null;
}

export function matchApprovedNavigationAnchors(
  value: unknown,
  origin: [number, number],
  destination: [number, number],
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !["google.com", "www.google.com", "maps.google.com"].includes(url.hostname) ||
        !/^\/maps\/dir\/?$/.test(url.pathname) || url.searchParams.get("api") !== "1") return null;
    // Place IDs can override coordinate text in Maps URLs. Opaque short links
    // and links naming places also cannot substantiate these ordered anchors.
    if (url.searchParams.has("origin_place_id") || url.searchParams.has("destination_place_id") ||
        ["api", "origin", "destination"].some((key) => url.searchParams.getAll(key).length !== 1)) return null;
    const mode = url.searchParams.get("travelmode");
    if (mode && mode !== "driving") return null;
    const start = parseNavigationAnchor(url.searchParams.get("origin"));
    const end = parseNavigationAnchor(url.searchParams.get("destination"));
    return start && end && sameAnchor(start, origin) && sameAnchor(end, destination) ? trimmed : null;
  } catch {
    return null;
  }
}
