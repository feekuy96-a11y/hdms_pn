import { calculatePolylineRoadDistanceMeters } from "./detour-presentation";
import { parseKmPostMeters } from "./highway-schema";
import type { FloodRoute } from "@/db/default-data";

/** A length, never a road-station label. Missing/invalid inputs remain unreported. */
export function formatPublicRouteDistance(meters: number | null | undefined): string | null {
  if (typeof meters !== "number" || !Number.isFinite(meters) || meters <= 0) return null;
  return meters >= 1000 ? `${(meters / 1000).toFixed(2)} กม.` : `${meters.toFixed(2)} ม.`;
}

export function publicFloodAffectedDistance(flood: Pick<FloodRoute, "km_start" | "km_end" | "coordinates_json">): string | null {
  const normalize = (v: string) => String(v || "").replace(/[๐-๙]/g, d => String(d.charCodeAt(0) - 0x0e50));
  const start = parseKmPostMeters(normalize(flood.km_start)), end = parseKmPostMeters(normalize(flood.km_end));
  if (start !== null && end !== null && start >= 0 && end >= 0 && start !== end) return formatPublicRouteDistance(Math.abs(end - start));
  return formatPublicRouteDistance(calculatePolylineRoadDistanceMeters(flood.coordinates_json));
}
