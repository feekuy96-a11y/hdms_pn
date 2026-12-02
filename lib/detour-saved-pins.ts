import type { DetourPointPhoto, DetourRoute } from "@/db/default-data";

type SavedDetourPins = Pick<DetourRoute, "lat_start" | "lon_start" | "lat_end" | "lon_end" | "detour_meta">;

function resolveSavedEndpoint(
  lat: number,
  lon: number,
  photo: DetourPointPhoto | null | undefined,
  fallback?: [number, number],
): { lat: number; lon: number } {
  if (Number.isFinite(lat) && Number.isFinite(lon) && lat !== 0 && lon !== 0 &&
      Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };

  // A legacy photo position is a complete saved pair. Never mix it with one
  // coordinate from an incomplete route pin or the snapped line.
  const { lat: photoLat, lon: photoLon } = photo ?? {};
  if (typeof photoLat === "number" && typeof photoLon === "number" &&
      Number.isFinite(photoLat) && Number.isFinite(photoLon) &&
      Math.abs(photoLat) <= 90 && Math.abs(photoLon) <= 180 &&
      (photoLat !== 0 || photoLon !== 0)) return { lat: photoLat, lon: photoLon };

  return { lat: fallback?.[1] ?? NaN, lon: fallback?.[0] ?? NaN };
}

/** Resolve the physical map pins once for display and navigation (forward line is [lon, lat]). */
export function resolveDetourPhotoPointCoords(detour: SavedDetourPins, forward: [number, number][]) {
  return {
    start: resolveSavedEndpoint(detour.lat_start, detour.lon_start, detour.detour_meta?.start_point_photo, forward[0]),
    end: resolveSavedEndpoint(detour.lat_end, detour.lon_end, detour.detour_meta?.end_point_photo, forward[forward.length - 1]),
  };
}
