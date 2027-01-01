import { resolveDetourGoogleMapsNavigation } from "@/lib/detour-navigation";
import { publicFloodAffectedDistance as floodAffectedDistance } from "@/lib/public-route-distance";
import { cleanPublicDetourAdvice } from "@/lib/public-detour-guidance";
import {
  FloodRoute,
  DetourRoute,
  DohOfficeLocation,
  DetourPointPhoto,
} from "@/db/default-data";
import { APP_CONFIG } from "@/lib/constants";
import { extractDirectionalAdvice, splitDetourAdviceByDirection } from "@/lib/gis-utils";
import {
  calculatePolylineRoadDistanceKm,
  defaultDetourDirection,
  detourDistanceMeters,
  detourDurationSeconds,
  getDetourTimelinePresentation,
  isDetourDirectionAllowed,
  isRecordedDetourDirection,
  parseDetourAdvice,
  type DetourDirection,
} from "@/lib/detour-presentation";
import {
  resolveRecordedFloodImpact,
  parseFloodDirectionMeta,
  normalizeMediaUrl,
} from "@/lib/flood-event-schema";
import { getTrafficPresentation } from "@/lib/traffic-presentation";
import { isMiniMapPoint, mountPositionMiniMap } from "./position-mini-map";

import { buildDetourStepsHtml, buildDetourTimelineSummaryHtml, buildMapGoogleNavigation } from "./detour-map-popup";
import { escapeHtml } from "./popup-html-escape";

export { escapeHtml } from "./popup-html-escape";

export const formatKmPost = (value: unknown) => {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (raw.includes("+")) return raw;
  const numeric = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(numeric) || numeric < 0) return raw;
  const meters = Math.round(Number.isInteger(numeric) && numeric >= 1000 ? numeric : numeric * 1000);
  const km = Math.floor(meters / 1000);
  const post = Math.round(meters % 1000).toString().padStart(3, "0");
  return `${km}+${post}`;
};

export { isCurrentFloodReport as isFloodLineVisibleOnCurrentMap } from "@/lib/flood-event-schema";

/**
 * ปรับพิกัดให้เป็น [Latitude, Longitude] สำหรับ Leaflet เสมอ
 * ป้องกันพิกัดสลับที่ทำให้ละติจูดพุ่งขึ้นไป 101 องศาลงทะเล
 */
export function toLeafletLatLng(coord: [number, number]): [number, number] {
  if (!coord || coord.length < 2) return [APP_CONFIG.DEFAULT_CENTER.lat, APP_CONFIG.DEFAULT_CENTER.lon];
  const [val1, val2] = coord;
  // ในประเทศไทย: Lat อยู่ระหว่าง 5 - 21 N, Lon อยู่ระหว่าง 97 - 106 E
  if (val1 > 50 && val2 < 30) {
    return [val2, val1];
  }
  return [val1, val2];
}

// Stable empty defaults. Using `= []` in destructured props creates a NEW array on every
// render, which made every overlay effect re-run on every render of the map component.
export const EMPTY_COORDS: [number, number][] = [];
export const EMPTY_LINES: [number, number][][] = [];
export const EMPTY_PICK_MARKERS: { lat: number; lon: number; label: string; mode: string }[] = [];

export const MAX_VISIBLE_SHIELDS = 200;
export const MAX_VERTEX_HANDLES = 400;

export interface ShieldCandidate {
  code: string;
  name: string;
  latlng: [number, number];
  isMain: boolean;
}

export interface FloodLineEntry {
  line: any;
  baseWeight: number;
  casing?: any;
  baseBorderWidth?: number;
}

export interface AnimatedLineEntry {
  line: any;
  motionDirection?: "forward" | "reverse" | "both";
  baseWeight: number;
  baseOpacity: number;
}

/**
 * Canvas paths cannot render a separate stroke on one polyline.  Draw a
 * non-interactive casing first, then the interactive foreground path.  This
 * keeps hit-testing and popups on one layer while only adding work when the
 * administrator has explicitly enabled a casing.
 */
export function addLineCasing(
  L: any,
  group: any,
  latLngs: [number, number][],
  style: { borderActive?: boolean; borderColor?: string; borderWidth?: number; opacity?: number },
  foregroundWeight: number,
  renderer: any,
) {
  if (!style.borderActive) return null;
  const borderWidth = Number(style.borderWidth);
  if (!Number.isFinite(borderWidth) || borderWidth <= 0) return null;
  return L.polyline(latLngs as any, {
    color: style.borderColor || "#ffffff",
    weight: foregroundWeight + borderWidth * 2,
    opacity: style.opacity ?? 1,
    interactive: false,
    renderer,
  }).addTo(group);
}

export const routeCodeOf = (props: any) => props?.route_no || props?.route_code || props?.ROAD_NO || props?.route || props?.code || "";
export const routeNameOf = (props: any) => props?.section_name || props?.route_name || props?.ROAD_NAME || props?.section || props?.name || "ทางหลวง";

export function geoJsonFeatures(data: any): any[] {
  if (!data) return [];
  if (Array.isArray(data.features)) return data.features;
  if (data.type === "Feature") return [data];
  return [];
}

export function parseRouteCoordinates(value: unknown): [number, number][] {
  if (Array.isArray(value)) return value as [number, number][];
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function lineAnimationClasses(style: { animation?: string; animationSpeed?: string | number } | undefined, allow: boolean): string {
  const animation = allow && style?.animation === "chaser" ? "doh-line-chaser"
    : allow && style?.animation === "pulse" ? "doh-line-pulse"
      : allow && style?.animation === "blink" ? "doh-line-blink"
        : allow && style?.animation === "arrows" ? "doh-line-arrows"
          : "";
  const speed = style?.animationSpeed === "slow" ? "doh-anim-slow" : style?.animationSpeed === "fast" ? "doh-anim-fast" : "";
  return `${animation} ${speed}`.trim();
}

export function dashArrayFor(style: { pattern?: string; dashArray?: string } | undefined): string | undefined {
  return style?.pattern === "dash" ? (style.dashArray || "8, 6")
    : style?.pattern === "dot" ? "2, 6"
      : style?.pattern === "long-dash-dot" ? "14, 6, 3, 6"
        : undefined;
}

// ---- Popup HTML builders (called lazily, only when a popup is actually opened) ----

function getResponsivePopupOptions(
  L: any,
  desktopMaxWidth: number,
  desktopMinWidth: number,
  className: string
) {
  const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1280;
  const isMobile = viewportWidth < 640;
  const maxWidth = isMobile
    ? Math.max(256, Math.min(desktopMaxWidth, viewportWidth - 32))
    : desktopMaxWidth;
  const minWidth = isMobile
    ? Math.min(desktopMinWidth, 260)
    : desktopMinWidth;

  return {
    maxWidth,
    minWidth,
    keepInView: isMobile,
    className: `hdms-popup-map ${className}`.trim(),
    // Leaflet positions overlays in map pixels. Reserve the popup frame and its
    // mobile close target so a near-edge detour marker can pan fully into view.
    autoPanPaddingTopLeft: L?.point ? L.point(isMobile ? 24 : 12, isMobile ? 16 : 56) : [isMobile ? 24 : 12, isMobile ? 16 : 56],
    autoPanPaddingBottomRight: L?.point ? L.point(isMobile ? 24 : 12, isMobile ? 112 : 24) : [isMobile ? 24 : 12, isMobile ? 112 : 24],
  };
}

// Both portals use this registry. Roles only select the existing controls and
// layout variant; callers never set Leaflet popup options themselves.
type MapPopupKind = "highway" | "highway-shield" | "office" | "flood" | "detour" | "endpoint" | "focused-endpoint";
type Point = [number, number];
type MapPopupOptions = {
  className: string;
  keepInView?: boolean;
  maxWidth?: number;
  minWidth?: number;
  autoPanPaddingTopLeft?: Point | { x: number; y: number };
  autoPanPaddingBottomRight?: Point | { x: number; y: number };
};

function resolveMapPopupOptions(L: any, kind: MapPopupKind, publicMode: boolean): MapPopupOptions {
  switch (kind) {
    case "highway":
    case "highway-shield":
      return { className: "hdms-popup-map", ...(!publicMode ? { autoPanPaddingTopLeft: L.point(8, 112) } : {}) };
    case "office":
      return getResponsivePopupOptions(L, 320, 220, "doh-office-leaflet-popup");
    case "flood":
      return { ...getResponsivePopupOptions(L, 370, 300, "doh-flood-leaflet-popup"), keepInView: false };
    case "detour":
      return { ...getResponsivePopupOptions(L, 440, 0, "doh-detour-leaflet-popup"), keepInView: false };
    case "focused-endpoint":
      return { ...getResponsivePopupOptions(L, 350, 0, "doh-detour-leaflet-popup"), keepInView: false };
    case "endpoint":
      return publicMode
        ? {
            ...getResponsivePopupOptions(L, 320, 0, "doh-detour-leaflet-popup"),
            keepInView: false,
            autoPanPaddingTopLeft: L.point(12, 16),
            autoPanPaddingBottomRight: L.point(12, 112),
          }
        : { ...getResponsivePopupOptions(L, 380, 0, "doh-detour-leaflet-popup"), keepInView: false };
  }
}

export function bindSharedMapPopup(
  L: any, map: any, layer: any, kind: Exclude<MapPopupKind, "highway">,
  publicMode: boolean, render: () => string | HTMLElement
) {
  const options = resolveMapPopupOptions(L, kind, publicMode);
  layer.bindPopup(() => {
    if (!publicMode &&
        (kind === "flood" || kind === "detour" || kind === "endpoint" || kind === "focused-endpoint")) {
      const container = map.getContainer() as HTMLElement;
      const popup = layer.getPopup?.();
      const currentOptions = resolveMapPopupOptions(L, kind, publicMode);
      // Reapply responsive baseline so a previous desktop-open never leaves
      // compact options behind when the window switches to mobile.
      if (popup) Object.assign(popup.options, currentOptions);
      // The desktop map can be a half-width or shallow pane. Measure on each
      // open, not at bind time, because workspace splitters change its size.
      if (window.innerWidth >= 1024 && popup && container.clientWidth > 0 && container.clientHeight > 0) {
        const compact = container.clientHeight < 560;
        popup.options.autoPanPaddingTopLeft = compact ? L.point(12, 16) : currentOptions.autoPanPaddingTopLeft;
        popup.options.autoPanPaddingBottomRight = compact ? L.point(12, 16) : currentOptions.autoPanPaddingBottomRight;
        const maxWidth = Math.max(1, Math.min(currentOptions.maxWidth ?? 440, container.clientWidth - 32));
        popup.options.maxWidth = maxWidth;
        popup.options.minWidth = Math.min(currentOptions.minWidth ?? 0, maxWidth);
      }
    }
    return render();
  }, options);
  if (kind !== "office" && kind !== "highway-shield") bindMapPopupInitialReveal(map, layer);
}

/** Mounts the thumbnail only after opening a flood popup without a usable picture. */
export function bindFloodMapPopup(
  L: typeof import("leaflet"), map: import("leaflet").Map, layer: import("leaflet").Layer,
  flood: FloodRoute, detourCount: number, publicMode: boolean,
) {
  let content: HTMLElement | undefined;
  bindSharedMapPopup(L, map, layer, "flood", publicMode, () => {
    // Leaflet can update the same open popup after marker activation. Preserve
    // the node so a refreshed layout does not replace its mounted mini-map.
    if (!content) {
      const template = document.createElement("template");
      template.innerHTML = buildFloodPopupHtml(flood, detourCount).trim();
      content = template.content.firstElementChild as HTMLElement;
    }
    return content;
  });
  let dispose: (() => void) | undefined;
  layer.on("popupopen", (event: import("leaflet").PopupEvent) => {
    dispose?.();
    const root = event.popup.getElement();
    const preview = root?.querySelector<HTMLElement>("[data-flood-position-preview]");
    const canvas = preview?.querySelector<HTMLElement>("[data-flood-position-map]");
    const status = preview?.querySelector<HTMLElement>("[data-flood-position-status]");
    if (!preview || !canvas || !status) return;
    const photo = root?.querySelector<HTMLButtonElement>("[data-flood-photo]");
    const image = photo?.querySelector("img");
    let stopMap: (() => void) | undefined;
    let started = false;
    const showPosition = () => {
      if (started) return;
      started = true;
      if (photo) {
        photo.classList.add("doh-flood-photo-retry");
        if (image) image.hidden = true;
        const retry = photo.querySelector<HTMLElement>("[data-photo-error]");
        if (retry) retry.hidden = false;
        photo.setAttribute("aria-label", "ลองเปิดภาพสถานการณ์อีกครั้ง");
      }
      preview.hidden = false;
      const line = parseRouteCoordinates(flood.coordinates_json).filter(isMiniMapPoint);
      const storedStart = [flood.lon_start, flood.lat_start];
      const point = line.length > 0 ? line[Math.floor(line.length / 2)] : storedStart;
      if (!isMiniMapPoint(point)) {
        status.textContent = "ไม่มีพิกัดเหตุการณ์สำหรับแสดงแผนที่";
        return;
      }
      try {
        stopMap = mountPositionMiniMap(L, canvas, {
          line,
          pins: [{ point, label: "●", color: "#b91c1c" }],
          lineColor: "#ef4444",
          onTilesReady: () => {
            canvas.parentElement?.classList.remove("invisible");
            status.hidden = true;
            preview.dataset.floodPositionPreview = "map";
          },
          onTilesUnavailable: () => { status.textContent = "โหลดแผนที่ตำแหน่งไม่สำเร็จ"; },
        });
      } catch {
        status.textContent = "โหลดแผนที่ตำแหน่งไม่สำเร็จ";
      }
    };
    image?.addEventListener("error", showPosition, { once: true });
    dispose = () => {
      image?.removeEventListener("error", showPosition);
      stopMap?.();
      dispose = undefined;
    };
    if (!image || (image.complete && image.naturalWidth === 0)) showPosition();
  });
  layer.on("popupclose remove", () => {
    dispose?.();
    content = undefined;
  });
}

export function openSharedHighwayPopup(L: any, map: any, latLng: unknown, publicMode: boolean, props: unknown, featureIsMain: boolean, color: string) {
  map.openPopup(buildHighwayPopupHtml(props, featureIsMain, color), latLng, resolveMapPopupOptions(L, "highway", publicMode));
}

export function buildHighwayShieldPopupHtml(code: string, name: string): string {
  return `<div class="px-3 py-2 pr-12"><strong>ทล.${escapeHtml(code)}</strong><br/>${escapeHtml(name)}</div>`;
}

export function buildHighwayPopupHtml(props: any, featureIsMain: boolean, color: string): string {
  const code = routeCodeOf(props);
  const name = routeNameOf(props);
  const lengthKm = props.length_km || "";
  return `
    <div class="doh-highway-popup w-[min(18.5rem,calc(100vw-2.25rem))] max-w-full text-xs p-[0.833em] sm:p-[1em] font-body bg-slate-950 text-white rounded-xl" style="border-top: 3px solid ${color}">
      <div class="hdms-map-popup-heading flex items-center justify-between pb-1.5 border-b doh-highway-divider gap-[0.667em]">
        <span class="text-white text-sm sm:text-base font-bold font-heading tracking-wide break-words">
          ${code ? `ทล.${escapeHtml(code)} ` : ""}${escapeHtml(name)}
        </span>
      </div>
      <div class="mt-2">
        ${props.km_start !== undefined && props.km_start !== null && String(props.km_start).trim() !== "" ? `<p class="text-amber-300 text-[0.75rem] mt-0.5 font-mono">ระหว่าง กม.${escapeHtml(formatKmPost(props.km_start))}${props.km_end !== undefined && props.km_end !== null && String(props.km_end).trim() !== "" ? ` ถึง กม.${escapeHtml(formatKmPost(props.km_end))}` : ""}</p>` : ""}
      </div>
      <div class="grid grid-cols-2 gap-[0.5em] mt-2.5 pt-2 border-t doh-highway-divider text-[0.75rem]">
        <div class="doh-highway-metric p-[0.5em] rounded-lg border">
          <span class="doh-highway-metric-label block text-[0.75rem]">ระยะทาง</span>
          <strong class="doh-highway-metric-value font-mono">${lengthKm ? `${escapeHtml(lengthKm)} กม.` : "ตามโครงข่าย"}</strong>
        </div>
        <div class="doh-highway-metric p-[0.5em] rounded-lg border">
          <span class="doh-highway-metric-label block text-[0.75rem]">ช่องจราจร</span>
          <strong class="doh-highway-metric-value font-mono text-[0.75rem]">${escapeHtml(props.lanes || "๔ ช่องจราจร")}</strong>
        </div>
        <div class="doh-highway-type col-span-2 mt-0.5 rounded-lg border px-[0.667em] py-[0.5em] text-center text-[0.75rem] font-semibold">
          ${featureIsMain ? "ทางหลวงสายหลัก" : "ทางหลวงสายรอง"}
        </div>
      </div>
    </div>
  `;
}

export function hasSeparateDetourLines(
  detour: DetourRoute,
  forward: [number, number][],
  reverse: [number, number][]
): boolean {
  if (detour.detour_meta?.carriageway_type === "SINGLE_CENTERLINE" || forward.length < 2 || reverse.length < 2) return false;
  if (forward.length !== reverse.length) return true;
  const same = (a: [number, number], b: [number, number]) => a[0] === b[0] && a[1] === b[1];
  return !forward.every((point, i) => same(point, reverse[i])) &&
    !forward.every((point, i) => same(point, reverse[reverse.length - 1 - i]));
}

export function hasDetourPointMetadata(photo?: DetourPointPhoto | null): boolean {
  if (!photo) return false;
  const hasCoord =
    typeof photo.lat === "number" &&
    Number.isFinite(photo.lat) &&
    typeof photo.lon === "number" &&
    Number.isFinite(photo.lon) &&
    Math.abs(photo.lat) <= 90 &&
    Math.abs(photo.lon) <= 180 &&
    (photo.lat !== 0 || photo.lon !== 0);
  const hasArea = Boolean(
    formatPopupAreaSegment("ต.", photo.subdistrict) ||
      formatPopupAreaSegment("อ.", photo.district) ||
      formatPopupAreaSegment("จ.", photo.province)
  );
  return Boolean(
    (typeof photo.url === "string" && photo.url.trim()) ||
      (typeof photo.caption === "string" && photo.caption.trim()) ||
      hasCoord ||
      hasArea
  );
}

export function resolveDetourPointPinCoord(
  photo: DetourPointPhoto | null | undefined,
  fallbackLat: number,
  fallbackLon: number
): { lat: number; lon: number } {
  const hasCustom =
    photo &&
    typeof photo.lat === "number" &&
    typeof photo.lon === "number" &&
    Number.isFinite(photo.lat) &&
    Number.isFinite(photo.lon) &&
    Math.abs(photo.lat) <= 90 &&
    Math.abs(photo.lon) <= 180 &&
    (photo.lat !== 0 || photo.lon !== 0);
  return hasCustom
    ? { lat: photo.lat!, lon: photo.lon! }
    : { lat: fallbackLat, lon: fallbackLon };
}

export function buildDetourFallbackPinSpec(
  point: "START" | "END",
  variant: "COMPACT" | "FULL" = "FULL",
  isFocusEndpoint = false
) {
  const compact = variant === "COMPACT";
  const size = compact ? 20 : 26;
  const label = point === "START" ? "A" : "B";
  const bg = point === "START" ? "#064e3b" : "#0c4a6e";
  const border = point === "START" ? "#10b981" : "#38bdf8";
  const text = point === "START" ? "#a7f3d0" : "#bae6fd";
  const pointClass = point === "START" ? "doh-detour-photo-start" : "doh-detour-photo-end";
  return {
    html: `<div class="doh-detour-photo-badge doh-detour-point-fallback" style="width:${size}px;height:${size}px;border-radius:999px;background:${bg};color:${text};border:2px solid ${border};display:flex;align-items:center;justify-content:center;font-weight:900;font-size:${compact ? 10 : 11}px;line-height:1;box-shadow:0 3px 10px rgba(0,0,0,0.6)"><span>${label}</span></div>`,
    className: `doh-detour-photo-point ${pointClass}${isFocusEndpoint ? " hdms-focus-endpoint" : ""}`,
    iconSize: [size, size] as [number, number],
    iconAnchor: [size / 2, size / 2] as [number, number],
  };
}

/** Presentation of stored point metadata; never infer a point caption from route advice. */
export function getDetourEndpointTextDetails(photo: DetourPointPhoto | null | undefined, pin: { lat: number; lon: number }) {
  const areaParts = [
    formatPopupAreaSegment("ต.", photo?.subdistrict),
    formatPopupAreaSegment("อ.", photo?.district),
    formatPopupAreaSegment("จ.", photo?.province),
  ].filter(Boolean);
  const valid = Number.isFinite(pin.lat) && Number.isFinite(pin.lon) &&
    Math.abs(pin.lat) <= 90 && Math.abs(pin.lon) <= 180 && (pin.lat !== 0 || pin.lon !== 0);
  return {
    area: areaParts.join(" ") || null,
    coordinate: valid ? `${pin.lat.toFixed(6)}, ${pin.lon.toFixed(6)}` : null,
    caption: typeof photo?.caption === "string" ? photo.caption.trim() || null : null,
  };
}

/** Keep the saved A/B identity separate from its role in the current direction. */
export function getPublicDetourEndpointLabel(
  detour: DetourRoute,
  point: "START" | "END",
  direction: DetourDirection,
  publicMode = true,
) {
  const reverse = direction === "REVERSE";
  const confirmed = isRecordedDetourDirection(detour.direction_mode) && isDetourDirectionAllowed(detour.direction_mode, direction);
  const letter = point === "START" ? "A" : "B";
  const begins = (point === "START") !== reverse;
  if (!publicMode) {
    const savedIdentity = point === "START" ? "จุดเริ่มต้น" : "จุดสิ้นสุด";
    const role = begins ? "ต้นทาง" : "ปลายทาง";
    const leg = reverse ? "ขากลับ B → A" : "ขาไป A → B";
    return { title: `${letter} · ${savedIdentity}`, trip: confirmed ? `${role}ของ${leg}` : "ยังไม่ยืนยันทิศทาง" };
  }
  const travelRole = begins ? "จุดเริ่มต้น" : "จุดสิ้นสุด";
  const travelDirection = reverse ? "ขากลับ (B → A)" : "ขาไป (A → B)";
  return {
    title: `จุด ${letter}`,
    trip: confirmed ? `${travelRole}${travelDirection}` : "ยังไม่ยืนยันทิศทาง",
  };
}

/** The map popup is entered from a physical pin, not from a selected itinerary. */
export function getPublicMapDetourEndpointLabel(detour: DetourRoute, point: "START" | "END") {
  const preferred = point === "START" ? "FORWARD" : "REVERSE";
  const direction = isDetourDirectionAllowed(detour.direction_mode, preferred)
    ? preferred : defaultDetourDirection(detour.direction_mode);
  const title = point === "START" ? "จุด A" : "จุด B";
  if (!direction) return { title, trip: "ยังไม่ยืนยันทิศทาง", direction, startsHere: false };
  const startsHere = direction === preferred;
  const directionArrow = direction === "FORWARD" ? "A → B" : "B → A";
  return {
    title,
    trip: `${startsHere ? "ต้นทาง" : "ปลายทาง"} ${directionArrow}`,
    direction,
    startsHere,
  };
}

export function labelPublicDetourEndpointMarker(
  marker: { getElement: () => HTMLElement | undefined; setTooltipContent: (content: string) => unknown },
  { title, trip }: ReturnType<typeof getPublicDetourEndpointLabel>,
) {
  const name = trip ? `${title} (${trip})` : title;
  marker.getElement()?.setAttribute("aria-label", name);
  marker.setTooltipContent(name);
}

const ENDPOINT_DETAIL_ICONS = {
  area: '<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  coordinate: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/>',
  note: '<path d="M3 18h3c4 0 3-11 8-11h7m-4-4 4 4-4 4M5 15l-2 3 2 3"/>',
  expand: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
};
function endpointIcon(kind: keyof typeof ENDPOINT_DETAIL_ICONS): string {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ENDPOINT_DETAIL_ICONS[kind]}</svg>`;
}

function buildEndpointDirectionGuide(detour: DetourRoute, direction: DetourDirection, publicMode: boolean): string {
  const description = detour.description || "";
  const mode = detour.direction_mode;
  const tripLabel = direction === "FORWARD" ? "ขาไป A → B" : "ขากลับ B → A";
  const content = (() => {
    if (!isRecordedDetourDirection(mode)) return "<p>ยังไม่ได้ยืนยันทิศทางการเดินทาง</p>";
    if (!isDetourDirectionAllowed(mode, direction)) return "<p>เส้นทางนี้ไม่เปิดให้เดินทางในทิศนี้</p>";
    const explicit = extractDirectionalAdvice(description);
    const sources = splitDetourAdviceByDirection(description, mode);
    const raw = (explicit.hasBoth
      ? (direction === "FORWARD" ? explicit.forward : explicit.reverse)
      : (direction === "FORWARD" ? sources.forwardText : sources.reverseText))
      .replace(/^\s*(?:ทิศทาง)?ขา(?:ไป|กลับ)(?:[^:\n]*)?:[ \t]*(?=\n|$)/gm, "")
      .trim();
    const displayAdvice = publicMode ? cleanPublicDetourAdvice(raw) : raw;
    const { steps } = parseDetourAdvice(displayAdvice);
    const notice = steps.find(step => /^(?:ยังไม่มีคำแนะนำ|เส้นทางเลี่ยงนี้เปิดใช้งานเฉพาะ)/.test(step));
    const forwardKm = calculatePolylineRoadDistanceKm(detour.coordinates_json);
    const distance = direction === "REVERSE" ? calculatePolylineRoadDistanceKm(detour.reverse_coordinates_json) || forwardKm : forwardKm;
    const condition = detour.detour_meta?.road_condition?.trim() ||
      (raw.match(/^\s*[-•–]?\s*สภาพเส้นทาง:\s*([^\n]+)/m)?.[1]?.trim()) || "ไม่ระบุ";
    const timeline = getDetourTimelinePresentation(
      displayAdvice,
      detourDistanceMeters(detour.detour_meta, direction),
      distance,
      "",
      "",
      condition,
      detourDurationSeconds(detour.detour_meta, direction)
    );
    const directions = notice || !steps.length
      ? `<p>${escapeHtml(notice || "ยังไม่มีคำแนะนำที่บันทึกในทิศทางนี้")}</p>`
      : `<ol class="doh-detour-step-list m-0 list-none p-0" role="list">${buildDetourStepsHtml(timeline.steps)}</ol>`;
    return `<div class="hdms-endpoint-guide-content">${directions}${buildDetourTimelineSummaryHtml(timeline, publicMode)}</div>`;
  })();
  return `<section data-endpoint-guide class="hdms-endpoint-guide" aria-label="คำแนะนำทางเลี่ยงตามทิศการเดินทาง">
    <h4>คำแนะนำทางเลี่ยงตามทิศการเดินทาง</h4>
    <p class="hdms-endpoint-guide-direction">${tripLabel}</p>
    ${content}
  </section>`;
}

export function buildMapDetourEndpointPopup(
  detour: DetourRoute,
  point: "START" | "END",
  photo: DetourPointPhoto | null | undefined,
  direction: DetourDirection,
  floodRoutes: FloodRoute[],
  pin: { lat: number; lon: number },
  publicMode: boolean,
): string {
  const photoUrl = normalizeMediaUrl(photo?.url);
  const safePhotoUrl = /^(?:https?:\/\/|data:image\/(?:png|jpe?g|webp|gif);base64,)/i.test(photoUrl) ? escapeHtml(photoUrl) : "";
  const { area, caption, coordinate } = getDetourEndpointTextDetails(photo, pin);
  const mapTrip = getPublicMapDetourEndpointLabel(detour, point);
  const { title, trip } = mapTrip;
  const letter = point === "START" ? "A" : "B";
  const departure = mapTrip.startsHere ? mapTrip.direction : null;
  const navigation = departure ? resolveDetourGoogleMapsNavigation(detour, departure, floodRoutes) : undefined;
  const photoControl = publicMode
    ? 'data-public-photo'
    : `onclick="const img=this.querySelector('img'); if(img) window.__openDetourPointPhoto?.(img.src,img.alt)"`;
  return `
    <section data-detour-endpoint="${point}" class="doh-detour-point-photo-popup hdms-endpoint-card hdms-detour-density font-body" aria-label="${escapeHtml(title)}">
      <header class="hdms-endpoint-header">
        <span class="hdms-endpoint-pin" aria-hidden="true">
          <svg viewBox="0 0 36 46" width="34" height="44"><path d="M18 2a15 15 0 0 0-15 15c0 10 15 25 15 25s15-15 15-25A15 15 0 0 0 18 2Z" fill="currentColor" stroke="var(--hdms-white)" stroke-width="2"/><text x="18" y="23" fill="var(--hdms-white)" text-anchor="middle" font-size="16" font-weight="800">${letter}</text></svg>
        </span>
        <div>
          <h3 data-endpoint-heading tabindex="-1">${escapeHtml(title)}</h3>
          <span class="citizen-endpoint-trip-direction hdms-endpoint-trip">${escapeHtml(trip)}</span>
        </div>
      </header>
      <div class="hdms-endpoint-body" data-endpoint-scroll tabindex="0" role="region" aria-label="รายละเอียดจุดและคำแนะนำทางเลี่ยง">
        ${safePhotoUrl ? `
          <button type="button" data-endpoint-photo ${photoControl} aria-haspopup="dialog" aria-label="เปิดภาพขนาดเต็ม ${escapeHtml(title)}" class="hdms-endpoint-photo">
            <img src="${safePhotoUrl}" alt="ภาพ${escapeHtml(title)}" class="citizen-detour-photo-image">
            <span class="hdms-endpoint-zoom" aria-hidden="true">${endpointIcon("expand")} ขยายภาพ</span>
            <span data-photo-error hidden>โหลดภาพตัวอย่างไม่สำเร็จ · แตะเพื่อลองเปิดภาพ</span>
          </button>` : ""}
        <div class="hdms-endpoint-details">
          ${!publicMode ? `<p class="hdms-endpoint-route">${escapeHtml(detour.route_name)}</p>` : ""}
          <p data-endpoint-locality class="hdms-endpoint-detail">${endpointIcon("area")}<span>${escapeHtml(area ?? "ยังไม่มีข้อมูลพื้นที่จุดนี้")}</span></p>
          <p data-endpoint-coordinate class="hdms-endpoint-detail hdms-endpoint-coordinate">${endpointIcon("coordinate")}<span>${coordinate ? `พิกัด: ${escapeHtml(coordinate)}` : "ยังไม่มีพิกัดจุดนี้"}</span></p>
          <p class="citizen-endpoint-caption hdms-endpoint-detail">${endpointIcon("note")}<span>${escapeHtml(caption ?? "ยังไม่มีคำอธิบายจุดนี้")}</span></p>
        </div>
        ${buildEndpointDirectionGuide(detour, mapTrip?.direction || direction, publicMode)}
      </div>
      <footer class="citizen-endpoint-actions hdms-endpoint-actions">
        ${departure ? buildMapGoogleNavigation(detour.id, departure, navigation, departure === "FORWARD" ? "A → B" : "B → A") : ""}
        ${publicMode ? '<button type="button" data-endpoint-focus>ดูตำแหน่งบนแผนที่</button>' : ""}
      </footer>
    </section>
  `;
}

/** Correct the initial popup reveal at most once, never an operator's pan/zoom. */
function bindMapPopupInitialReveal(map: any, layer: any) {
  layer.on("popupopen", ({ popup }: { popup: { getElement: () => HTMLElement | null } }) => {
    const popupElement = popup.getElement();
    if (!popupElement) return;
    const publicMobileEndpoint = window.innerWidth < 640 &&
      Boolean(popupElement.closest(".citizen-ui") && popupElement.querySelector("[data-detour-endpoint]"));
    const mapContainer = map.getContainer() as HTMLElement;
    if (publicMobileEndpoint) {
      popupElement.style.removeProperty("translate");
      delete popupElement.dataset.hdmsEndpointViewportShift;
    }
    let remeasureFrame = 0;
    const cancelForZoomKey = (event: KeyboardEvent) => {
      if (event.key === "+" || event.key === "-" || event.key === "=") cancelReveal();
    };
    const cancelReveal = () => {
      clearTimeout(revealTimer);
      if (remeasureFrame) cancelAnimationFrame(remeasureFrame);
      map.off("dragstart zoomstart", cancelReveal);
      layer.off("popupclose", cancelReveal);
      popupElement.removeEventListener("pointerdown", cancelReveal, true);
      mapContainer.removeEventListener("pointerdown", cancelReveal, true);
      mapContainer.removeEventListener("wheel", cancelReveal, true);
      mapContainer.removeEventListener("keydown", cancelForZoomKey, true);
    };
    const revealTimer = setTimeout(() => {
      if (!popupElement.isConnected) { cancelReveal(); return; }
      if (publicMobileEndpoint) map.stop();
      const bounds = mapContainer.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) { cancelReveal(); return; }
      const inset = 12;
      const left = Math.max(0, bounds.left) + inset;
      const right = Math.min(document.documentElement.clientWidth, bounds.right) - inset;
      const visibleTop = Math.max(0, bounds.top);
      const header = document.querySelector("header.doh-header")?.getBoundingClientRect();
      const overlapsMapTop = header && header.width > 0 && header.height > 0 &&
        header.left < right && header.right > left && header.top <= visibleTop && header.bottom > visibleTop;
      const inspectMapStatus = popupElement.querySelector(".hdms-endpoint-card, [data-detour-map-popup]");
      const statusRow = inspectMapStatus
        ? map.getContainer().closest("[data-hdms-map]")?.querySelector(".hdms-map-status-head")?.getBoundingClientRect()
        : undefined;
      const mobileStatusBottom = statusRow && window.innerWidth < 640 && statusRow.width > 0 &&
        statusRow.height > 0 && statusRow.top >= visibleTop - inset && statusRow.top < visibleTop + 70
        ? statusRow.bottom
        : visibleTop;
      const top = Math.max(mobileStatusBottom, overlapsMapTop ? header.bottom : visibleTop) + inset;
      let bottom = Math.min(document.documentElement.clientHeight, bounds.bottom) - inset;
      if (publicMobileEndpoint) {
        const portal = mapContainer.closest(".citizen-ui");
        for (const control of portal?.querySelectorAll<HTMLElement>(".citizen-map-focus, .citizen-nav") ?? []) {
          const box = control.getBoundingClientRect();
          if (box.height && box.width && box.top > bounds.top + bounds.height / 2 &&
              box.top < bottom && box.left < right && box.right > left) bottom = box.top - inset;
        }
        // Size the scrollable body to the gap above the focus controls, so
        // both the popup footer and the separate exit/return controls stay usable.
        popupElement.style.setProperty("--hdms-endpoint-visible-height", `${Math.max(118, bottom - top - 18)}px`);
      }
      if (right <= left || bottom <= top) { cancelReveal(); return; }
      const frame = popupElement.getBoundingClientRect();
      // If a popup cannot all fit, keep the heading and close control in view.
      const offset = (start: number, end: number, min: number, max: number) => {
        if (end - start > max - min) return start - min;
        if (start < min) return start - min;
        if (end > max) return end - max;
        return 0;
      };
      const x = Math.round(offset(frame.left, frame.right, left, right));
      const y = Math.round(offset(frame.top, frame.bottom, top, bottom));
      if (x || y) map.panBy([x, y], { animate: false });
      if (!publicMobileEndpoint) { cancelReveal(); return; }
      // Leaflet can discard a pan while a marker click and focus refresh
      // overlap. If the settled frame is still clipped, shift just this
      // card once; do not pull the map again or point its tip at another pin.
      remeasureFrame = requestAnimationFrame(() => {
        if (popupElement.isConnected) {
          const visible = popupElement.getBoundingClientRect();
          const rx = Math.round(offset(visible.left, visible.right, left, right));
          const ry = Math.round(offset(visible.top, visible.bottom, top, bottom));
          if (rx || ry) {
            popupElement.style.translate = `${-rx}px ${-ry}px`;
            popupElement.dataset.hdmsEndpointViewportShift = "true";
          }
        }
        cancelReveal();
      });
    }, 450);
    // An in-flight programmatic focus fit must not cancel the first reveal.
    // A fresh touch, wheel or keyboard zoom still wins on the mobile map.
    map.on(publicMobileEndpoint ? "dragstart" : "dragstart zoomstart", cancelReveal);
    if (publicMobileEndpoint) {
      mapContainer.addEventListener("pointerdown", cancelReveal, true);
      mapContainer.addEventListener("wheel", cancelReveal, { capture: true, passive: true });
      mapContainer.addEventListener("keydown", cancelForZoomKey, true);
    }
    layer.on("popupclose", cancelReveal);
    popupElement.addEventListener("pointerdown", cancelReveal, true);
  });
}

/** Both public overview and focused endpoints bind the same one-popup interaction. */
export function bindPublicEndpointInspector(
  L: any, map: any, marker: any, _markers: Map<"START" | "END", any>, point: "START" | "END",
  openFocus: () => void, keepFocusBarClear: boolean,
) {
  let detach: (() => void) | undefined;
  marker.on("popupclose", () => { detach?.(); detach = undefined; });
  marker.on("popupopen", (event: { popup: { getElement: () => HTMLElement | null; options: { autoPanPaddingTopLeft: unknown; autoPanPaddingBottomRight: unknown }; update: () => void } }) => {
    if (keepFocusBarClear) {
      const bounds = map.getContainer().getBoundingClientRect();
      const bar = map.getContainer().parentElement?.parentElement?.querySelector('[data-testid="gis-focus-mode-bar"]')?.getBoundingClientRect();
      if (bar) {
        const wide = window.innerWidth >= 640;
        event.popup.options.autoPanPaddingTopLeft = L.point(12, wide ? Math.max(64, Math.ceil(bar.bottom - bounds.top + 12)) : 16);
        event.popup.options.autoPanPaddingBottomRight = L.point(12, wide ? 24 : Math.max(112, Math.ceil(bounds.bottom - bar.top + 8)));
        event.popup.update();
      }
    }
    // Leaflet may replace the rendered card after popupopen. Delegate from
    // the stable popup container so a second marker open or layout update
    // cannot discard the action handlers with the old card.
    const container = event.popup.getElement();
    if (!container) return;
    detach?.();
    const handleClick = (click: MouseEvent) => {
      const control = click.target instanceof Element
        ? click.target.closest<HTMLButtonElement>("[data-endpoint-focus]")
        : null;
      if (!control || !container.contains(control) || !control.closest("[data-detour-endpoint]")) return;
      map.closePopup();
      if (keepFocusBarClear) map.panTo(marker.getLatLng(), { animate: false });
      openFocus();
    };
    const handleKeyDown = (key: KeyboardEvent) => {
      if (key.key !== "Escape" || !(key.target instanceof Element) || !key.target.closest("[data-detour-endpoint]")) return;
      key.stopPropagation();
      map.closePopup();
      marker.getElement()?.focus({ preventScroll: true });
    };
    container.addEventListener("click", handleClick);
    container.addEventListener("keydown", handleKeyDown);
    detach = () => {
      container.removeEventListener("click", handleClick);
      container.removeEventListener("keydown", handleKeyDown);
    };
    container.querySelector<HTMLElement>("[data-endpoint-heading]")?.focus({ preventScroll: true });
  });
}

export function formatPopupAreaSegment(prefix: string, value?: string | null): string | null {
  const trimmed = String(value ?? "").trim();
  if (!trimmed || trimmed === "-") return null;
  return trimmed.startsWith(prefix) ? trimmed : `${prefix}${trimmed}`;
}

export function formatPopupAreaLine(flood: FloodRoute): string | null {
  const sub = formatPopupAreaSegment("ต.", flood.subdistrict);
  const dist = formatPopupAreaSegment("อ.", flood.district);
  const provRaw =
    flood.province ||
    (flood.direction_meta as { province?: string } | undefined)?.province;
  const prov = formatPopupAreaSegment("จ.", provRaw);
  const parts = [sub, dist, prov].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(" ") : null;
}

export function formatPopupRelativeUpdate(iso?: string | null): string {
  if (!iso) return "อัปเดต ไม่ระบุเวลา";
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return "อัปเดต ไม่ระบุเวลา";
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "อัปเดต เมื่อสักครู่";
  if (mins < 60) return `อัปเดต ${mins} นาทีที่แล้ว`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `อัปเดต ${hours} ชม.ที่แล้ว`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `อัปเดต ${days} วันที่แล้ว`;
  return `อัปเดต ${new Date(ts).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "2-digit" })}`;
}


export function resolvePopupTrafficStatus(flood: FloodRoute): { label: string; badgeClass: string; accentColor: string } {
  const presentation = getTrafficPresentation(
    flood.traffic_status,
    flood.water_level_cm ?? 0,
    flood.direction_meta?.trafficStatusDetail
  );
  return {
    label: presentation.label,
    badgeClass: presentation.popupBadgeClass,
    accentColor: presentation.hex,
  };
}

export function buildFloodPopupHtml(flood: FloodRoute, detourCount = 0): string {
  const meta = parseFloodDirectionMeta(flood.direction_meta, flood);
  const waterKnown = meta.waterLevelKnown;
  const lanesText = resolveRecordedFloodImpact(flood, meta);
  const lanesDisplay = lanesText || "ไม่ระบุ";
  const statusInfo = resolvePopupTrafficStatus(flood);
  const routeBadge = /^(?:ทล|ปน)\.?\s*/i.test(String(flood.route_no || "")) ? String(flood.route_no) : `ทล.${flood.route_no}`;
  const areaLine = formatPopupAreaLine(flood);
  const photoUrl = normalizeMediaUrl(meta.photos?.[0]?.dataUrl || flood.latest_photo_url || "");
  const safePhoto = /^(?:https?:\/\/|data:image\/(?:png|jpe?g|webp|gif|avif);base64,|\/(?!\/))/i.test(photoUrl) ? escapeHtml(photoUrl) : "";
  const relativeUpdate = formatPopupRelativeUpdate(flood.updated_at || meta.updatedAt);
  const safeId = escapeHtml(flood.id);
  const kmText = `กม.${formatKmPost(flood.km_start)} – ${formatKmPost(flood.km_end)}`;
  const affectedDistance = floodAffectedDistance(flood);

  const isClosed = flood.traffic_status === "CLOSED";
  const statusThemeClass = isClosed
    ? "status-red"
    : statusInfo.accentColor === "#38bdf8"
      ? "status-sky"
      : statusInfo.accentColor === "#10b981"
        ? "status-green"
        : "status-amber";

  return `
    <div class="doh-flood-popup-card w-[min(360px,calc(100vw-24px))] max-w-full max-h-[min(52dvh,21rem)] sm:max-h-[min(85dvh,34rem)] overflow-y-auto overscroll-contain p-3 font-body text-slate-100 bg-[#142638] rounded-2xl shadow-2xl flex flex-col gap-2 border border-[#526D83]/40">
      <!-- ส่วนที่ 1: Header (แถวเดียว) -->
      <div class="hdms-map-popup-heading flex items-center justify-between gap-2 shrink-0">
        <div class="flex items-center gap-2 min-w-0 flex-wrap">
          <span class="shrink-0 rounded-lg bg-[#F6A52F] px-2 py-0.5 font-heading text-xs font-black text-slate-950 shadow">
            ${escapeHtml(routeBadge)}
          </span>
          <span class="min-w-0 font-heading text-sm sm:text-base font-bold leading-snug text-white break-words">
            ${escapeHtml(flood.section_name)}
          </span>
        </div>
      </div>

      <!-- ส่วนที่ 2: ภาพเหตุการณ์ (ทันทีใต้ Header, aspect 16:7) -->
      <div class="relative overflow-hidden rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)] aspect-[16/7] w-full shrink-0">
        ${safePhoto
          ? `<button type="button" data-flood-photo data-public-photo aria-haspopup="dialog" aria-label="ขยายภาพสถานการณ์เต็มจอ" class="block h-full w-full cursor-zoom-in">
              <img src="${safePhoto}" alt="ภาพสถานการณ์น้ำท่วม ${escapeHtml(flood.section_name)}" class="h-full w-full object-cover">
              <span data-photo-error hidden>ลองเปิดภาพอีกครั้ง</span>
            </button>`
          : ""}
        <div data-flood-position-preview="pending" role="group" aria-label="ตำแหน่งเหตุการณ์บนแผนที่" class="absolute inset-0 isolate" ${safePhoto ? "hidden" : ""}>
          <div class="absolute inset-0 invisible"><div class="h-full w-full" data-flood-position-map></div></div>
          <div data-flood-position-status class="absolute inset-0 grid place-items-center bg-[var(--bg-input)] p-2 text-center text-[11px] text-slate-400">กำลังโหลดแผนที่ตำแหน่ง…</div>
        </div>
      </div>

      <!-- ส่วนที่ 3: สถานะจราจร (ทันทีใต้ภาพในแถบสีตามสถานะจริง) -->
      <div class="doh-flood-popup-status-bar flex items-center gap-2 rounded-xl px-2.5 py-2 shrink-0 border ${statusThemeClass}">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
        <span class="doh-flood-popup-status font-heading text-xs sm:text-sm font-bold leading-snug break-words">
          ${escapeHtml(statusInfo.label)}
        </span>
      </div>

      <!-- ส่วนที่ 4: ข้อมูลสำคัญ 2 ช่อง (จัด Grid 2 คอลัมน์) -->
      <div class="grid grid-cols-2 gap-2 shrink-0">
        <!-- ซ้าย: ระดับน้ำล่าสุด -->
        <div class="rounded-xl bg-[var(--bg-input)] p-2 border border-[var(--border-subtle)] flex flex-col justify-center">
          <div class="text-[11px] text-slate-400 font-medium leading-none mb-1">ระดับน้ำล่าสุด</div>
          ${waterKnown
            ? `<div class="flex items-baseline gap-1 mt-0.5">
                <strong class="doh-flood-popup-water font-heading font-black text-xl sm:text-2xl text-[color:var(--status-warning-low-ink)] tabular-nums leading-none">${escapeHtml(flood.water_level_cm ?? 0)}</strong>
                <span class="text-xs text-[color:var(--status-warning-low-ink)] font-bold">ซม.</span>
              </div>`
            : `<div class="doh-flood-popup-water font-heading font-bold text-xs sm:text-sm text-[color:var(--status-warning-low-ink)] mt-0.5 leading-tight">รอตรวจสอบระดับน้ำ</div>`}
        </div>

        <!-- ขวา: ส่วนของถนนที่ได้รับผลกระทบ -->
        <div class="rounded-xl bg-[var(--bg-input)] p-2 border border-[var(--border-subtle)] flex flex-col justify-center">
          <div class="text-[11px] text-slate-400 font-medium leading-none mb-1">ส่วนที่ได้รับผลกระทบ</div>
          <strong class="font-heading font-bold text-xs sm:text-sm text-white leading-tight block break-words mt-0.5">${escapeHtml(lanesDisplay)}</strong>
        </div>
      </div>

      <!-- ส่วนที่ 5: ตำแหน่งและเวลา (3 แถวต่อเนื่องกัน gap-1 = 4px) -->
      <div class="flex flex-col gap-1 text-xs shrink-0 pt-0.5">
        <!-- แถว 1: ตำแหน่ง กม. -->
        <div class="flex items-center gap-1.5 text-slate-200">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#F6A52F" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
          <span class="font-medium tabular-nums">${escapeHtml(kmText)}</span>
        </div>

        ${affectedDistance ? `<div data-flood-affected-distance class="citizen-flood-measured-length hdms-guide-copy flex items-center gap-1.5 font-semibold tabular-nums">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="m7 3-4 18m14-18 4 18M12 3v3m0 3v3m0 3v3m0 2v1"/></svg>
          <span>ระยะช่วงน้ำท่วม <strong>${escapeHtml(affectedDistance)}</strong></span>
        </div>` : ""}
        <!-- แถว 2: พื้นที่ ตำบล/อำเภอ -->
        ${areaLine ? `
          <div class="doh-flood-popup-area flex items-center gap-1.5 text-slate-300">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-slate-400" aria-hidden="true"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>
            <span class="min-w-0 break-words">${escapeHtml(areaLine)}</span>
          </div>
        ` : ""}

        <!-- แถว 3: เวลา + Badge ทางเลี่ยง -->
        <div class="flex items-center justify-between gap-2 pt-0.5">
          <div class="flex items-center gap-1.5 text-slate-400 text-xs min-w-0">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            <span class="truncate">${escapeHtml(relativeUpdate)}</span>
          </div>
          ${detourCount > 0 ? `
            <button
              type="button"
              onclick="window.__openFloodDetourDossier && window.__openFloodDetourDossier('${safeId}')"
              class="shrink-0 inline-flex items-center rounded-full border border-amber-500/40 bg-[#3a2010] px-2.5 py-0.5 text-[11px] font-bold text-[#F6A52F] hover:bg-[#4a2b16] transition cursor-pointer"
            >
              <span>ทางเลี่ยง ${detourCount} สาย</span>
            </button>
          ` : `<span class="shrink-0 text-[11px] text-slate-500 font-medium">ไม่มีทางเลี่ยง</span>`}
        </div>
      </div>

      <!-- ส่วนที่ 6: ปุ่มดำเนินการ (2 ปุ่มแถวเดียวกัน กว้างเท่ากัน min-h-11 = 44px) -->
      <div class="grid grid-cols-2 gap-2 pt-1 shrink-0">
        <button
          type="button"
          onclick="window.__openFloodDossier && window.__openFloodDossier('${safeId}')"
          class="min-h-11 rounded-xl bg-[#F6A52F] hover:bg-[#e29320] active:bg-[#c97f14] px-3 py-2 font-heading text-xs sm:text-sm font-black text-slate-950 shadow-md transition cursor-pointer flex items-center justify-center text-center leading-tight touch-manipulation"
        >
          <span>ดูรายละเอียด</span>
        </button>
        <button
          type="button"
          aria-label="ดูตำแหน่งบนแผนที่"
          onclick="window.__focusFloodOnMap && window.__focusFloodOnMap('${safeId}')"
          class="min-h-11 rounded-xl border border-[var(--hdms-control-edge)] bg-[var(--bg-input)] hover:bg-[var(--state-hover)] active:bg-[var(--state-selected)] px-3 py-2 font-heading text-xs sm:text-sm font-bold text-white shadow-md transition cursor-pointer flex items-center justify-center text-center leading-tight touch-manipulation"
        >
          <span>ดูบนแผนที่</span>
        </button>
      </div>
    </div>
  `;
}

export function buildOfficePopupHtml(office: DohOfficeLocation): string {
  const isHq = office.type === "HEADQUARTERS";
  return `
    <div class="w-[min(17.5rem,calc(100vw-2.25rem))] max-w-full text-xs p-[0.833em] font-body text-slate-100">
      <div class="hdms-map-popup-heading">
      <div class="flex items-center gap-[0.5em] mb-1">
        <span class="bg-amber-400 text-slate-950 text-[0.75rem] font-bold px-[0.5em] py-[0.067em] rounded font-heading">
          ${isHq ? "สำนักงานใหญ่" : "หมวดทางหลวง"}
        </span>
      </div>
      <h4 class="font-bold text-white text-sm font-heading break-words">${escapeHtml(office.name)}</h4>
      </div>
      <p class="text-slate-300 text-[0.75rem] mt-1 break-words">${escapeHtml(office.address)}</p>
      <div class="mt-2 pt-1.5 border-t border-slate-700 flex items-center justify-between gap-[0.667em]">
        <a href="tel:${String(office.phone ?? "").replace(/[^0-9]/g, "")}" class="text-amber-300 hover:underline font-bold text-xs inline-flex items-center gap-[0.333em] min-h-[2.75rem]">
          📞 ${escapeHtml(office.phone)}
        </a>
        <a href="https://www.google.com/maps/dir/?api=1&destination=${office.lat},${office.lon}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center min-h-[2.75rem] bg-amber-500 text-slate-950 px-[0.833em] py-[0.5em] rounded-lg text-xs font-bold hover:bg-amber-400 shrink-0">
          นำทาง
        </a>
      </div>
    </div>
  `;
}
