import { resolveDetourGoogleMapsNavigation } from "@/lib/detour-navigation";
import { formatPublicRouteDistance, publicFloodAffectedDistance } from "@/lib/public-route-distance";
import { cleanPublicDetourAdvice, publicDetourDirectionText } from "@/lib/public-detour-guidance";
import {
  SystemDataPayload,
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
  detourDirectionDetailedBadge,
  detourDistanceMeters,
  detourDurationSeconds,
  getDetourTimelinePresentation,
  isDetourDirectionAllowed,
  isRecordedDetourDirection,
  parseDetourAdvice,
  type DetourDirection,
  type DetourTimelinePresentation,
  type DetourTimelineStep,
} from "@/lib/detour-presentation";
import {
  resolveRecordedFloodImpact,
  parseFloodDirectionMeta,
  resolveFloodWaterReading,
  normalizeMediaUrl,
} from "@/lib/flood-event-schema";
import { getLinkedEventsForDetour } from "@/lib/event-detour-links";
import { getTrafficPresentation } from "@/lib/traffic-presentation";
import { isMiniMapPoint, mountPositionMiniMap } from "./position-mini-map";

export const escapeHtml = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[character] || character));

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

export function isFloodLineVisibleOnCurrentMap(flood: FloodRoute): boolean {
  if (!flood.is_active) return false;
  const reading = resolveFloodWaterReading(flood.direction_meta, flood.water_level_cm);
  // รายการที่ 3: หากยืนยันระดับน้ำล่าสุดเป็น 0 ซม. ให้ซ่อนเส้นน้ำท่วมออกจากแผนที่สถานการณ์ปัจจุบัน (แต่ถ้าไม่ทราบระดับน้ำ ไม่ตีความเป็น 0)
  if (reading.confirmedZero) return false;
  return true;
}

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

// Bring path layers of the given groups to the top of the shared canvas, in the order given.
// Highway lines are never touched, so they stay at the bottom without re-sorting thousands of paths.
export function raisePathLayers(...groups: any[]) {
  groups.forEach((group) => {
    group?.eachLayer?.((layer: any) => {
      if (typeof layer.bringToFront === "function") layer.bringToFront();
    });
  });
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
  layer.bindPopup(render, resolveMapPopupOptions(L, kind, publicMode));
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
      template.innerHTML = buildFloodPopupHtml(flood, detourCount, publicMode).trim();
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

function getDetourStepIconSvg(iconType: DetourTimelineStep["iconType"]): string {
  switch (iconType) {
    case "start":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" class="hdms-guide-icon doh-detour-step-icon--start shrink-0" aria-hidden="true"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 0 1 0-5 2.5 2.5 0 0 1 0 5z"/></svg>`;
    case "end":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--end shrink-0" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>`;
    case "turn_right":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--turn shrink-0" aria-hidden="true"><polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/></svg>`;
    case "turn_left":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--turn shrink-0" aria-hidden="true"><polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/></svg>`;
    case "slight_right":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--guide shrink-0" aria-hidden="true"><line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/></svg>`;
    case "slight_left":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--guide shrink-0" aria-hidden="true"><line x1="17" y1="17" x2="7" y2="7"/><polyline points="17 7 7 7 7 17"/></svg>`;
    case "uturn":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--uturn shrink-0" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/></svg>`;
    case "roundabout":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--guide shrink-0" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`;
    case "instruction":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" class="hdms-guide-icon shrink-0" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>`;
    case "straight":
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="hdms-guide-icon doh-detour-step-icon--turn shrink-0" aria-hidden="true"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>`;
  }
}

function buildDetourStepsHtml(steps: DetourTimelineStep[]): string {
  return steps
    .map((step, idx) => {
      const isLast = idx === steps.length - 1;
      const iconSvg = getDetourStepIconSvg(step.iconType);

      return `
      <li class="doh-detour-step-row relative flex items-start" data-guidance-maneuver="${step.iconType}">
        ${!isLast ? `<div class="doh-detour-timeline-line absolute left-[0.6875rem] top-6 bottom-[-8px] border-l-2 border-dashed border-amber-500/45" aria-hidden="true"></div>` : ""}
        <div class="doh-detour-step-number hdms-guide-number relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-black tabular-nums shadow" aria-hidden="true">
          ${step.stepNumber}
        </div>
        <div class="doh-detour-step-card hdms-guide-card flex-1 min-w-0 rounded-lg border shadow-sm">
          <div class="doh-detour-step-top">
            <div class="doh-detour-step-lead">
              ${iconSvg}
              <span class="doh-detour-step-title hdms-guide-title font-bold text-xs font-heading break-words">${escapeHtml(step.title)}</span>
            </div>
            ${step.badge ? `<span class="doh-detour-step-badge hdms-guide-badge shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold">
              ${escapeHtml(step.badge)}
            </span>` : ""}
          </div>
          ${step.detail ? `<p class="doh-detour-step-detail hdms-guide-copy mt-1 text-xs leading-relaxed break-words [overflow-wrap:anywhere]">${escapeHtml(step.detail)}</p>` : ""}
        </div>
      </li>
    `;
    })
    .join("");
}

function buildDetourTimelineSummaryHtml(presentation: DetourTimelinePresentation, publicMode = false): string {
  const knownCondition = presentation.roadCondition !== "ไม่ระบุ" && presentation.roadCondition !== "-";
  const conditionClass = knownCondition
    ? "border-emerald-500/70 bg-emerald-950/80 text-emerald-200"
    : "border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]";
  const duration = presentation.estimatedDurationText.replace(/^เวลา(?=ประมาณ)/, "");
  const isEstimate = duration.startsWith("ประมาณ ");
  return `
      <div class="doh-detour-metrics">
        <div class="doh-detour-metric-card hdms-guide-card rounded-xl border">
          <div class="doh-detour-metric-label hdms-guide-copy flex items-center gap-1 text-[11px] font-medium leading-none mb-1">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M4 19h4"/><path d="M10 19h4"/><path d="M16 19h4"/><path d="M5 13 9 5h6l4 8"/></svg>
            <span>ระยะทางรวม</span>
          </div>
          <strong class="doh-detour-metric-value hdms-guide-title font-heading font-bold tabular-nums">${escapeHtml(publicMode ? formatPublicRouteDistance(presentation.totalDistanceKm * 1000) ?? "ไม่ระบุ" :
            presentation.totalDistanceKm > 0 ? `${presentation.totalDistanceFormatted} กม.` : "ไม่ระบุ")}</strong>
        </div>
        <div class="doh-detour-metric-card hdms-guide-card rounded-xl border">
          <div class="doh-detour-metric-label hdms-guide-copy flex items-center gap-1 text-[11px] font-medium leading-none mb-1">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            <span>เวลาเดินทาง</span>
          </div>
          <strong class="doh-detour-metric-value hdms-guide-title font-heading font-bold tabular-nums"${isEstimate ? ' data-detour-estimate' : ''}>${escapeHtml(duration)}</strong>
        </div>
      </div>
      <div class="doh-detour-condition-row flex flex-wrap items-center justify-between gap-2 border-t border-surface pt-2 text-xs">
        <div class="doh-detour-condition-label hdms-guide-title flex items-center gap-1.5 font-bold text-xs">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/></svg>
          <span>สภาพเส้นทาง</span>
        </div>
        <span class="doh-detour-condition-badge rounded-full border ${conditionClass} px-2.5 py-0.5 text-xs font-semibold inline-flex items-center gap-1">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
          <span>${escapeHtml(presentation.roadCondition)}</span>
        </span>
      </div>
  `;
}

export function buildDetourTimelineSectionHtml(presentation: DetourTimelinePresentation, publicMode = false): string {
  if (!presentation.steps.length) {
    return `<div class="doh-detour-empty hdms-guide-card hdms-guide-warning rounded-xl border p-3 text-xs text-center">${escapeHtml(presentation.directionNotice || "ไม่มีข้อมูลขั้นตอนการเดินทางสำหรับทิศทางนี้")}</div>`;
  }

  return `
    <div class="space-y-2">
      <ol class="doh-detour-step-list m-0 list-none p-0" role="list">
        ${buildDetourStepsHtml(presentation.steps)}
      </ol>
      ${buildDetourTimelineSummaryHtml(presentation, publicMode)}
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

export function buildDetourPopupHtml(
  detour: DetourRoute,
  defaultDir: DetourDirection = "FORWARD",
  systemData?: SystemDataPayload,
  publicMode = false,
  autoForward = false,
): string {
  const dirMode = detour.direction_mode || "TWO_WAY";
  const { forwardText, reverseText } = splitDetourAdviceByDirection(detour.description || "", dirMode);
  const safeId = String(detour.id || "").replace(/[^a-zA-Z0-9_-]/g, "_");
  const recorded = isRecordedDetourDirection(publicMode ? detour.direction_mode : dirMode);
  const needsPublicChoice = publicMode && detour.direction_mode === "TWO_WAY";
  const startsForward = publicMode && autoForward && isDetourDirectionAllowed(detour.direction_mode, "FORWARD");
  const initialNavigation = startsForward
    ? resolveDetourGoogleMapsNavigation(detour, "FORWARD", systemData?.floodRoutes)
    : undefined;
  const forwardLabel = publicMode ? publicDetourDirectionText(detour, "FORWARD").label : "ขาไป A → B";
  const reverseLabel = publicMode ? publicDetourDirectionText(detour, "REVERSE").label : "ขากลับ B → A";
  const fwdAllowed = isDetourDirectionAllowed(dirMode, "FORWARD");
  const revAllowed = isDetourDirectionAllowed(dirMode, "REVERSE");
  const isRev = !startsForward && revAllowed && (!fwdAllowed || defaultDir === "REVERSE");

  const navigationData = needsPublicChoice || initialNavigation
    ? `${initialNavigation ? "data-auto-forward-detour" : "data-public-detour-choice"} data-fwd="${escapeHtml(forwardLabel)}" data-rev="${escapeHtml(reverseLabel)}"`
    : "";
  const navigationDisabled = initialNavigation
    ? initialNavigation.isValid ? "" : `disabled aria-disabled="true" title="${escapeHtml(initialNavigation.warning || "เส้นทางยังไม่พร้อมสำหรับการนำทาง")}"`
    : needsPublicChoice ? 'disabled aria-disabled="true"'
    : recorded ? "" : 'disabled aria-disabled="true" title="รอเจ้าหน้าที่ตรวจสอบทิศทางเดินรถ"';
  const navigationDirection = initialNavigation
    ? `document.getElementById('detour-btn-rev-${safeId}')?.getAttribute('aria-pressed') === 'true' ? 'REVERSE' : 'FORWARD'`
    : `window.__getDetourCurrentDir ? window.__getDetourCurrentDir('${safeId}') : '${defaultDir}'`;

  const linkedEvents = systemData ? getLinkedEventsForDetour(detour, systemData) : [];
  const linked = linkedEvents[0]?.primaryFlood ?? null;
  const startHint = linked ? `ทล.${linked.route_no} (${linked.section_name})` : detour.route_name;
  const areaParts = [
    linked?.subdistrict ? `ต.${linked.subdistrict}` : "",
    linked?.district ? `อ.${linked.district}` : "",
    linked?.province ? `จ.${linked.province}` : "",
  ].filter(Boolean);
  const endHint = areaParts.length ? `(${areaParts.join(" ")})` : "";

  const fwdRoadKm = calculatePolylineRoadDistanceKm(detour.coordinates_json);
  const revPolyKmRaw = calculatePolylineRoadDistanceKm(detour.reverse_coordinates_json);
  const revRoadKm = revPolyKmRaw > 0 ? revPolyKmRaw : fwdRoadKm;

  const forwardPresentation = getDetourTimelinePresentation(
    publicMode ? cleanPublicDetourAdvice(forwardText) : forwardText,
    detourDistanceMeters(detour.detour_meta, "FORWARD"),
    fwdRoadKm,
    startHint,
    endHint,
    detour.detour_meta?.road_condition,
    detourDurationSeconds(detour.detour_meta, "FORWARD")
  );

  const reversePresentation = getDetourTimelinePresentation(
    publicMode ? cleanPublicDetourAdvice(reverseText) : reverseText,
    detourDistanceMeters(detour.detour_meta, "REVERSE"),
    revRoadKm,
    endHint || startHint,
    startHint,
    detour.detour_meta?.road_condition,
    detourDurationSeconds(detour.detour_meta, "REVERSE")
  );

  if (publicMode) {
    for (const presentation of [forwardPresentation, reversePresentation]) {
      presentation.steps = presentation.steps.map(step => ({ ...step, badge: step.badge === "0 กม." ? "" : step.badge }));
    }
  }

  const scopeText = linkedEvents.length > 0
    ? linkedEvents
        .map((ev) => `ทล.${ev.routeNo}${ev.kmRangeLabel ? ` ${ev.kmRangeLabel}` : ` (${ev.sectionName})`}`)
        .join(" · ")
    : (detour.flood_id_ref ? "เชื่อมโยงจุดน้ำท่วม" : "ทางเลี่ยงอิสระ (โครงข่ายทางหลวง)");

  const directionBtnClass = "min-h-[2.75rem] py-2 px-2.5 text-xs font-bold rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 border disabled:cursor-not-allowed";

  return `
    <div class="doh-detour-popup hdms-detour-density text-xs max-w-full max-h-[min(54dvh,21.875rem)] sm:max-h-none overflow-y-auto sm:overflow-visible overscroll-contain font-body rounded-2xl border-t-4 border-amber-500 flex flex-col gap-2.5 select-text">
      <!-- ส่วนที่ 1: Header (แถวเดียว: ไอคอนทางเลี่ยง + ชื่อ + ป้ายโหมดทิศทาง) -->
      <div class="doh-detour-header hdms-map-popup-heading flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-surface shrink-0">
        <div class="flex items-center gap-2 min-w-0">
          <span class="doh-detour-header-badge inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-amber-500/45 bg-amber-500/15 text-amber-300" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m16 3 4 4-4 4"/><path d="M20 7H9a4 4 0 0 0-4 4v1"/><path d="m8 21-4-4 4-4"/><path d="M4 17h11a4 4 0 0 0 4-4v-1"/></svg>
          </span>
          <h4 class="doh-detour-heading font-bold text-sm sm:text-base font-heading leading-tight break-words">เส้นทางเลี่ยง</h4>
        </div>
        <span class="doh-detour-mode-badge rounded-full border border-amber-500/45 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300 whitespace-nowrap shrink-0">
          ${escapeHtml(detourDirectionDetailedBadge(dirMode))}
        </span>
      </div>

      <!-- ส่วนที่ 2: การ์ดระบุชื่อทางเลี่ยงและจุดเชื่อมโยง (Rule 2: โทนเหลืองอำพันมีขอบ + สัญลักษณ์เส้นประ) -->
      <div class="doh-detour-hero-card hdms-guide-card rounded-xl border p-2.5 flex items-start gap-2.5 shadow-sm shrink-0">
        <div class="doh-detour-hero-icon hdms-guide-icon-tile w-8 h-8 rounded-lg flex items-center justify-center shrink-0 shadow-sm" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 18H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3"/><path d="M19 6h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-3"/><path d="M8 12h2"/><path d="M14 12h2"/><path d="m14 9 3 3-3 3"/></svg>
        </div>
        <div class="min-w-0 flex-1">
          <h5 class="doh-detour-route-name hdms-guide-title font-bold text-xs sm:text-sm font-heading leading-snug break-words [overflow-wrap:anywhere]">${escapeHtml(detour.route_name)}</h5>
          <p class="doh-detour-scope hdms-guide-copy text-xs mt-0.5 break-words [overflow-wrap:anywhere] flex items-start gap-1.5">
            <span class="doh-detour-dash-sample mt-1.5 inline-block w-3.5 shrink-0 border-t-2 border-dashed border-amber-400" aria-hidden="true"></span>
            <span class="min-w-0 flex-1">${escapeHtml(scopeText)}</span>
          </p>
        </div>
      </div>

      <!-- ส่วนที่ 3: สวิตช์เลือกทิศทาง (Rule 4 + Rule 10: ≥ 44px touch target) -->
      <div class="shrink-0">
        <div class="doh-detour-section-label hdms-guide-title text-xs font-bold mb-1.5">เลือกทิศทางการเดินทาง</div>
        <div role="group" aria-label="เลือกทิศทางการเดินทาง" class="doh-detour-dir-group hdms-contrast-switch hdms-guide-card grid grid-cols-2 gap-1 rounded-xl border p-1">
          <button
            type="button"
            id="detour-btn-fwd-${safeId}"
            aria-label="${escapeHtml(forwardLabel)}${publicMode && forwardLabel === reverseLabel ? " (A → B)" : ""}"
            aria-pressed="${!isRev && fwdAllowed ? "true" : "false"}"
            ${fwdAllowed ? "" : "disabled aria-disabled=\"true\""}
            onclick="window.__toggleDetourPopupDir && window.__toggleDetourPopupDir('${safeId}', 'FORWARD', true)"
            class="${directionBtnClass}"
          >
            <span>${publicMode ? `A ไป B<br><small>${escapeHtml(forwardLabel.replace(/(ทล\.|ปน\.)(?=[0-9])/g, "$1 "))}</small>` : "ขาไป (A → B)"}</span>
          </button>
          <button
            type="button"
            id="detour-btn-rev-${safeId}"
            aria-label="${escapeHtml(reverseLabel)}${publicMode && forwardLabel === reverseLabel ? " (B → A)" : ""}"
            aria-pressed="${isRev ? "true" : "false"}"
            ${revAllowed ? "" : "disabled aria-disabled=\"true\""}
            onclick="window.__toggleDetourPopupDir && window.__toggleDetourPopupDir('${safeId}', 'REVERSE', true)"
            class="${directionBtnClass}"
          >
            <span>${publicMode ? `B ไป A<br><small>${escapeHtml(reverseLabel.replace(/(ทล\.|ปน\.)(?=[0-9])/g, "$1 "))}</small>` : "ขากลับ (B → A)"}</span>
          </button>
        </div>
        ${recorded ? "" : `<p class="doh-detour-unconfirmed hdms-guide-warning mt-1.5 text-xs rounded-lg border px-2.5 py-1.5" role="status">⚠️ ยังไม่ได้ยืนยันทิศทางเดินรถ กรุณาตรวจสอบกับเจ้าหน้าที่ก่อนเดินทาง</p>`}
      </div>

      <!-- ส่วนที่ 4: คำแนะนำเส้นทางและสรุปตัวเลข (tabular-nums) -->
      <div class="shrink-0">
        <div class="flex items-center gap-1.5 mb-1.5">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" class="doh-detour-advice-icon hdms-guide-accent shrink-0" aria-hidden="true"><path d="M5 19V9a4 4 0 0 1 4-4h9"/><path d="m15 2 3 3-3 3"/><path d="M9 19h10"/><path d="m16 16 3 3-3 3"/></svg>
          <span class="doh-detour-section-label hdms-guide-title font-bold text-xs font-heading">คำแนะนำเส้นทาง</span>
        </div>
        <div id="detour-desc-fwd-${safeId}" class="${!isRev ? "block" : "hidden"} sm:max-h-48 sm:overflow-y-auto sm:overscroll-contain sm:pr-0.5">
          ${buildDetourTimelineSectionHtml(forwardPresentation, publicMode)}
        </div>
        <div id="detour-desc-rev-${safeId}" class="${isRev ? "block" : "hidden"} sm:max-h-48 sm:overflow-y-auto sm:overscroll-contain sm:pr-0.5">
          ${buildDetourTimelineSectionHtml(reversePresentation, publicMode)}
        </div>
      </div>

      <!-- ส่วนที่ 5: ปุ่มดำเนินการ (CTA อำพันทอง + ปุ่มโฟกัสแผนที่ ≥ 44px) -->
      <div class="doh-detour-actions pt-2 border-t border-surface flex flex-col sm:grid sm:grid-cols-2 gap-2 shrink-0">
        <button
          type="button"
          id="detour-nav-btn-${safeId}"
          ${navigationData}
          ${navigationDisabled}
          onclick="window.__openDetourGoogleMaps && window.__openDetourGoogleMaps('${safeId}', ${navigationDirection})"
          class="doh-detour-nav-btn w-full min-h-[2.75rem] py-2 px-3 bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-slate-950 rounded-xl flex items-center justify-between gap-2 shadow-md transition touch-manipulation cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <div class="flex items-center gap-2 min-w-0">
            <div class="doh-detour-nav-pin doh-detour-nav-icon w-6 h-6 rounded-full flex items-center justify-center shrink-0 shadow-sm" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 0 1 0-5 2.5 2.5 0 0 1 0 5z"/></svg>
            </div>
            <div class="text-left min-w-0">
              <div class="doh-detour-nav-label font-black text-xs leading-tight">${publicMode ? "ดูบน Google Map" : "ดูบน Google Maps"}</div>
              <div id="detour-nav-subtext-${safeId}" class="doh-detour-nav-sub text-[11px] font-bold leading-tight mt-0.5">
                ${needsPublicChoice && !initialNavigation ? "เลือกฝั่งที่คุณจะเริ่มเดินทาง" : publicMode ? escapeHtml(isRev ? reverseLabel : forwardLabel) : isRev ? "(ขากลับ B ➔ A)" : "(ขาไป A ➔ B)"}
              </div>
            </div>
          </div>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
        </button>

        <button
          type="button"
          onclick="window.__openDetourModal && window.__openDetourModal('${escapeHtml(detour.id)}')"
          class="doh-detour-detail-btn hdms-map-control w-full min-h-[2.75rem] py-2 px-3 border font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-sm transition touch-manipulation cursor-pointer shrink-0"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg>
          <span>ดูตำแหน่งบนแผนที่</span>
        </button>
      </div>
    </div>
  `;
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
  if (!direction) return { title, trip: "ยังไม่ยืนยันทิศทาง", direction, action: null };
  const startsHere = direction === preferred;
  const directionText = direction === "FORWARD" ? "A ไป B" : "B ไป A";
  const directionArrow = direction === "FORWARD" ? "A → B" : "B → A";
  return {
    title,
    trip: `${startsHere ? "จุดเริ่มต้น" : "จุดสิ้นสุด"}ขา ${directionText}`,
    direction,
    action: startsHere ? `เลือกนำทาง ${directionArrow}` : `ดูทิศทางที่เปิด ${directionArrow}`,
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
    const savedSteps = publicMode
      ? timeline.steps.map(step => ({ ...step, badge: step.badge === "0 กม." ? "" : step.badge }))
      : timeline.steps;
    const directions = notice || !steps.length
      ? `<p>${escapeHtml(notice || "ยังไม่มีคำแนะนำที่บันทึกในทิศทางนี้")}</p>`
      : `<ol class="doh-detour-step-list m-0 list-none p-0" role="list">${buildDetourStepsHtml(savedSteps)}</ol>`;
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
  _floodRoutes: FloodRoute[],
  pin: { lat: number; lon: number },
  publicMode: boolean,
): string {
  const photoUrl = normalizeMediaUrl(photo?.url);
  const safePhotoUrl = /^(?:https?:\/\/|data:image\/(?:png|jpe?g|webp|gif);base64,)/i.test(photoUrl) ? escapeHtml(photoUrl) : "";
  const { area, caption, coordinate } = getDetourEndpointTextDetails(photo, pin);
  const mapTrip = publicMode ? getPublicMapDetourEndpointLabel(detour, point) : null;
  const { title, trip } = mapTrip || getPublicDetourEndpointLabel(detour, point, direction, false);
  const letter = point === "START" ? "A" : "B";
  const endpointNav = coordinate ? `https://www.google.com/maps/dir/?api=1&destination=${pin.lat.toFixed(6)},${pin.lon.toFixed(6)}&travelmode=driving` : "";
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
            <img src="${safePhotoUrl}" alt="ภาพ${publicMode ? "" : "จุด "}${escapeHtml(title)}" class="citizen-detour-photo-image">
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
            ${publicMode
              ? `${mapTrip?.action ? `<button type="button" data-detour-id="${escapeHtml(detour.id)}" data-endpoint-choose>${escapeHtml(mapTrip?.action)}</button>` : ""}
                <button type="button" data-endpoint-focus>ดูตำแหน่งบนแผนที่</button>`
              : `${endpointNav ? `<a href="${escapeHtml(endpointNav)}" target="_blank" rel="noopener noreferrer">🧭 ดูบน Google Maps</a>` : '<p aria-disabled="true">ไม่มีพิกัดนำทาง</p>'}
                <button type="button" data-detour-id="${escapeHtml(detour.id)}" onclick="window.__openDetourModal?.(this.dataset.detourId)">ดูคำแนะนำทางเลี่ยง</button>`}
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
      const inset = 12;
      const left = Math.max(0, bounds.left) + inset;
      const right = Math.min(document.documentElement.clientWidth, bounds.right) - inset;
      const visibleTop = Math.max(0, bounds.top);
      const header = document.querySelector("header.doh-header")?.getBoundingClientRect();
      const overlapsMapTop = header && header.width > 0 && header.height > 0 &&
        header.left < right && header.right > left && header.top <= visibleTop && header.bottom > visibleTop;
      const endpoint = popupElement.querySelector(".hdms-endpoint-card");
      const statusRow = endpoint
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
        ? click.target.closest<HTMLButtonElement>("[data-endpoint-choose], [data-endpoint-focus]")
        : null;
      if (!control || !container.contains(control) || !control.closest("[data-detour-endpoint]")) return;
      const detourId = control.dataset.detourId;
      if (detourId) {
        map.closePopup();
        (window as unknown as { __openDetourModal?: (id: string, direction?: DetourDirection) => void })
          .__openDetourModal?.(detourId, point === "START" ? "FORWARD" : "REVERSE");
      } else if (control.hasAttribute("data-endpoint-focus")) {
        map.closePopup();
        if (keepFocusBarClear) map.panTo(marker.getLatLng(), { animate: false });
        openFocus();
      }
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

export function buildFloodPopupHtml(flood: FloodRoute, detourCount = 0, publicMode = false): string {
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
  const affectedDistance = publicMode ? publicFloodAffectedDistance(flood) : null;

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

        ${affectedDistance ? `<div class="citizen-flood-measured-length flex items-center gap-1.5 tabular-nums">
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
