"use client";

import { MapPin } from "lucide-react";
import type { DetourPointPhoto, DetourRoute } from "@/db/default-data";
import type { DetourDirection } from "@/lib/detour-presentation";
import { normalizeMediaUrl } from "@/lib/flood-event-schema";
import { resolveDetourPhotoPointCoords } from "@/components/map/longdo-layer-builders";
import {
  getDetourEndpointTextDetails,
  getPublicDetourEndpointLabel,
  parseRouteCoordinates,
} from "@/components/map/longdo-map-popups";

type Pin = { lat: number; lon: number };

function readPin(value: unknown): Pin | null {
  if (!Array.isArray(value)) return null;
  const [lon, lat] = value;
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 &&
    Math.abs(lat) <= 90 && (lon !== 0 || lat !== 0) ? { lon, lat } : null;
}

function matchesPoint(p: Pin, q: Pin | null) {
  return !!q && Number.isFinite(q.lat) && Number.isFinite(q.lon) &&
    p.lon.toFixed(6) === q.lon.toFixed(6) && p.lat.toFixed(6) === q.lat.toFixed(6);
}

export function DetourEndpointDetailsCard({
  detour, direction, compact = false, includeDestination = false,
}: {
  detour: DetourRoute;
  direction: DetourDirection;
  compact?: boolean;
  includeDestination?: boolean;
}) {
  const forward = parseRouteCoordinates(detour.coordinates_json);
  const reverse = direction === "REVERSE" ? parseRouteCoordinates(detour.reverse_coordinates_json) : [];
  const pins = resolveDetourPhotoPointCoords(detour, forward);
  const points = direction === "REVERSE" ? (["END", "START"] as const) : (["START", "END"] as const);

  return points.slice(0, includeDestination ? 2 : 1).map((point) => {
    const isA = point === "START";
    const photo = isA ? detour.detour_meta?.start_point_photo : detour.detour_meta?.end_point_photo;
    const pin = isA ? pins.start : pins.end;
    const reversePoint = readPin(reverse.length >= 2 ? reverse[isA ? reverse.length - 1 : 0] : undefined);
    const sharesSavedPoint = reversePoint
      ? matchesPoint(reversePoint, pin) || matchesPoint(reversePoint, readPin(forward[isA ? 0 : forward.length - 1]))
      : direction !== "REVERSE" || (reverse.length === 0 && detour.detour_meta?.is_asymmetric !== true);
    return (
      <EndpointCard key={point} detour={detour} direction={direction} compact={compact} point={point}
        pin={sharesSavedPoint ? pin : reversePoint ?? { lat: NaN, lon: NaN }}
        photo={sharesSavedPoint ? photo : undefined} />
    );
  });
}

function EndpointCard({ detour, direction, compact, point, pin, photo }: {
  detour: DetourRoute; direction: DetourDirection; compact: boolean; point: "START" | "END";
  pin: Pin; photo?: DetourPointPhoto;
}) {
  const details = getDetourEndpointTextDetails(photo, pin);
  const { title, trip } = getPublicDetourEndpointLabel(detour, point, direction);
  const source = normalizeMediaUrl(photo?.url);
  const photoUrl = /^(?:https?:\/\/|data:image\/(?:png|jpe?g|webp|gif);base64,|data:image\/svg\+xml,|\/(?!\/))/i.test(source) ? source : "";

  return (
    <section aria-label={`ข้อมูล${title}`} className="mt-2.5 min-w-0 space-y-1.5 rounded-xl border border-slate-700/80 bg-[#0d1b36] p-2.5 text-xs text-slate-200">
      <header className="flex flex-wrap items-center gap-1.5 font-heading font-bold text-amber-300">
        <MapPin aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        <span>{title}</span>
      </header>
      <p className="text-slate-300">{trip}</p>
      <p className="break-words">{details.area ?? "ยังไม่มีข้อมูลพื้นที่จุดนี้"}</p>
      <p className="break-words font-mono">{details.coordinate ? `พิกัด: ${details.coordinate}` : "ยังไม่มีพิกัดจุดนี้"}</p>
      <p className="break-words leading-snug">{details.caption ?? "ยังไม่มีคำอธิบายจุดนี้"}</p>
      {photoUrl && (
        <img
          src={photoUrl}
          alt={details.caption || `ภาพ${title}`}
          className={`w-full rounded-lg border border-slate-800 bg-slate-950 ${compact ? "h-36 object-cover" : "h-auto max-h-[min(42dvh,20rem)] object-contain"}`}
        />
      )}
    </section>
  );
}
