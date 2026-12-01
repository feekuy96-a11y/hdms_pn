export type IncidentPathPoint = readonly [lon: number, lat: number];

function isPoint(value: unknown): value is IncidentPathPoint {
  if (!Array.isArray(value) || value.length < 2) return false;
  const [lon, lat] = value;
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 &&
    Math.abs(lat) <= 85.05112878 && (lon !== 0 || lat !== 0);
}

const rad = Math.PI / 180;
const projectedY = (lat: number) => Math.asinh(Math.tan(lat * rad));
function length(a: IncidentPathPoint, b: IncidentPathPoint): number {
  const d = Math.sin((b[1] - a[1]) * rad / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((b[0] - a[0]) * rad / 2) ** 2;
  return 2 * Math.asin(Math.sqrt(Math.min(1, d)));
}

/** Half the cumulative geographic length, interpolated on the displayed Leaflet segment. */
export function incidentPolylineMidpoint(coordinates: readonly unknown[]): [lat: number, lon: number] | null {
  if (coordinates.length < 2 || !coordinates.every(isPoint)) return null;
  const segments = coordinates.slice(1).map((end, i) => length(coordinates[i], end));
  const total = segments.reduce((sum, size) => sum + size, 0);
  if (!Number.isFinite(total) || total <= 0) return null;
  let remaining = total / 2;
  for (let i = 0; i < segments.length; i++) {
    const size = segments[i];
    if (size > 0 && remaining <= size) {
      const [fromLon, fromLat] = coordinates[i];
      const [toLon, toLat] = coordinates[i + 1];
      const t = remaining / size;
      const y = projectedY(fromLat) + (projectedY(toLat) - projectedY(fromLat)) * t;
      return [Math.atan(Math.sinh(y)) / rad, fromLon + (toLon - fromLon) * t];
    }
    remaining -= size;
  }
  return null;
}

export function floodIncidentAnchor(coordinates: readonly unknown[], lon: unknown, lat: unknown) {
  const midpoint = incidentPolylineMidpoint(coordinates);
  if (midpoint) return { position: midpoint, recordedStart: false };
  const from = [lon, lat];
  return isPoint(from) ? { position: [from[1], from[0]] as [number, number], recordedStart: true } : null;
}
