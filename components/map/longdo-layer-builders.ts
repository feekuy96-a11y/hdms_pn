import { floodIncidentAnchor } from "./incident-polyline-midpoint";
import { FLOOD_WAVE_PATH } from "@/lib/flood-map-symbol";
import type { DetourRoute, FloodRoute, SystemDataPayload } from "@/db/default-data";
import { DEFAULT_MAP_STYLES } from "@/lib/constants";
import { getLinkedEventsForDetour } from "@/lib/event-detour-links";
import { parseFloodDirectionMeta, resolveFloodWaterReading } from "@/lib/flood-event-schema";
import { getTrafficPresentation, TRAFFIC_ACCENT } from "@/lib/traffic-presentation";
import {
  escapeHtml,
  geoJsonFeatures,
  parseRouteCoordinates,
  routeCodeOf,
  routeNameOf,
  resolveDetourPointPinCoord,
  toLeafletLatLng,
  type ShieldCandidate,
} from "./longdo-map-popups";

export type MapStyleConfig = typeof DEFAULT_MAP_STYLES;

export interface DivIconSpec {
  html: string;
  className: string;
  iconSize: [number, number];
  iconAnchor: [number, number];
}

export interface FloodMarkerCandidate {
  flood: FloodRoute;
  lat: number;
  lon: number;
  dirCode: string;
  zIndex: number;
  capsuleClass: string;
  statusLabel: string;
  sideBadge: string;
  levelText: string;
  recordedStart: boolean;
}

export type FloodPinPresentation = Pick<FloodMarkerCandidate, "capsuleClass" | "statusLabel" | "sideBadge" | "levelText"> & {
  flood: Pick<FloodRoute, "route_no">;
  segmentCount?: number;
};

const FLOOD_PIN_Z_INDEX = {
  red: 1000,
  orange: 800,
  amber: 700,
  sky: 600,
  slate: 400,
  emerald: 200,
} as const;

/** รวบรวมรายชื่อสายทางหลวงสำหรับแสดงในกล่องคำอธิบายแผนที่ (Legend) */
export function collectLegendRoutes(
  highwayLayers: SystemDataPayload["highwayLayers"] | undefined,
  type: "MAIN_HIGHWAY" | "SECOND_HIGHWAY"
): { code: string; name: string }[] {
  const routes = new globalThis.Map<string, string>();
  (highwayLayers || []).forEach((layer) => {
    if (!layer.is_visible) return;
    (layer.geojson_data?.features || []).forEach((feature: any) => {
      const props = feature.properties || {};
      const featureType =
        props.highway_type ||
        (layer.layer_id === "SECOND_HIGHWAY" ? "SECOND_HIGHWAY" : "MAIN_HIGHWAY");
      const code =
        props.route_no || props.route_code || props.ROAD_NO || props.route || props.code;
      const name =
        props.section_name ||
        props.route_name ||
        props.ROAD_NAME ||
        props.section ||
        props.name ||
        "ไม่ระบุชื่อตอน";
      if (featureType === type && props.is_visible !== false && code) {
        routes.set(`${String(code)}::${String(name)}`, String(name));
      }
    });
  });
  return [...routes.entries()]
    .map(([key, name]) => ({ code: key.split("::")[0], name }))
    .sort(
      (a, b) =>
        a.code.localeCompare(b.code, "th", { numeric: true }) ||
        a.name.localeCompare(b.name, "th")
    );
}

/** รวบรวมจุดกึ่งกลางสายทางหลวงสำหรับปักป้ายหมายเลขทางหลวง (Shields) */
export function collectHighwayShieldCandidates(
  highwayLayers: SystemDataPayload["highwayLayers"] | undefined
): ShieldCandidate[] {
  const items: ShieldCandidate[] = [];
  (highwayLayers || []).forEach((layer) => {
    if (!layer.is_visible) return;
    const layerIsMain = layer.layer_id === "MAIN_HIGHWAY";
    geoJsonFeatures(layer.geojson_data).forEach((feature: any) => {
      const props = feature?.properties || {};
      if (props.is_visible === false) return;
      const geometry = feature?.geometry;
      const code = routeCodeOf(props);
      if (!code || !geometry || !["LineString", "MultiLineString"].includes(geometry.type)) return;
      const featureIsMain =
        props.highway_type === "MAIN_HIGHWAY"
          ? true
          : props.highway_type === "SECOND_HIGHWAY"
            ? false
            : layerIsMain;
      const line =
        geometry.type === "LineString" ? geometry.coordinates : geometry.coordinates.flat(1);
      const midpoint = line[Math.floor(line.length / 2)];
      if (!midpoint) return;
      items.push({
        code: String(code),
        name: String(routeNameOf(props)),
        latlng: toLeafletLatLng(midpoint),
        isMain: featureIsMain,
      });
    });
  });
  return items;
}

/** รวบรวมหมายเลขทางหลวงที่มีเหตุน้ำท่วมกำลังใช้งานอยู่ (เพื่อให้แสดงแม้ซูมออกไกล) */
export function collectCriticalHighwayRouteNos(
  floodRoutes: FloodRoute[] | undefined
): Set<string> {
  const set = new Set<string>();
  (floodRoutes || []).forEach((f) => {
    if (f.is_active && f.route_no) {
      set.add(String(f.route_no).replace(/^ทล\.?/i, "").trim());
    }
  });
  return set;
}

/** ตรวจสอบว่าควรแสดงฟีเจอร์สายทางหลวงนี้ตามระดับซูมและตัวกรองหรือไม่ */
export function shouldShowHighwayFeature(
  feature: any,
  isLayerMain: boolean,
  showMainHwy: boolean,
  showSecHwy: boolean,
  showSecondaryAtCurrentZoom: boolean,
  criticalHighwayRouteNos: Set<string>,
  isFilterActive = false,
  highlightHighwayRouteNos: string[] = [],
  searchQuery = ""
): boolean {
  if (feature?.properties?.is_visible === false) return false;
  const type = feature?.properties?.highway_type;
  const featureIsMain =
    type === "MAIN_HIGHWAY" ? true : type === "SECOND_HIGHWAY" ? false : isLayerMain;
  if (!(featureIsMain ? showMainHwy : showSecHwy)) return false;
  const normalize = (value: string) => value.replace(/^ทล\.?\s*/i, "").trim();
  const code = normalize(String(routeCodeOf(feature?.properties)));
  // Keep the legacy zoom arguments compatible; road geometry is visible at every zoom.
  void showSecondaryAtCurrentZoom;
  void criticalHighwayRouteNos;
  if (!isFilterActive && !searchQuery.trim()) return true;
  return highlightHighwayRouteNos.some((value) => normalize(value) === code);
}

/** คำนวณ style และความหนาเส้นสายทางหลวงตามจำนวนช่องจราจรและระดับซูม */
export function resolveHighwayForegroundStyle(
  feature: any,
  isLayerMain: boolean,
  mapStyles: MapStyleConfig,
  fallbackWeight: number,
  isLowZoom: boolean
) {
  const props = feature?.properties || {};
  const featureIsMain =
    props.highway_type === "MAIN_HIGHWAY"
      ? true
      : props.highway_type === "SECOND_HIGHWAY"
        ? false
        : isLayerMain;
  const featureStyle = featureIsMain ? mapStyles.primary : mapStyles.secondary;
  let featureWeight = featureStyle?.weight || fallbackWeight;
  if (props.lanes) {
    const lanesStr = String(props.lanes);
    if (lanesStr.includes("๘") || lanesStr.includes("8")) featureWeight = 8.5;
    else if (lanesStr.includes("๖") || lanesStr.includes("6")) featureWeight = 7.5;
    else if (lanesStr.includes("๔") || lanesStr.includes("4")) featureWeight = 5.5;
    else if (lanesStr.includes("๒") || lanesStr.includes("2")) featureWeight = 3.5;
  }
  if (isLowZoom) featureWeight = Math.max(2, featureWeight * 0.8);
  return { featureStyle, featureWeight };
}

/** หาทิศทางเริ่มต้นของ Popup เส้นทางเลี่ยงจากความสัมพันธ์เหตุการณ์น้ำท่วมหรือ direction_mode */
export function resolveDetourDefaultDirection(
  detour: DetourRoute,
  systemData: SystemDataPayload
): "FORWARD" | "REVERSE" {
  const linkedEvents = getLinkedEventsForDetour(detour, systemData);
  const linkedFlood = linkedEvents[0]?.primaryFlood ?? null;
  const linkedMeta = linkedFlood
    ? parseFloodDirectionMeta(linkedFlood.direction_meta, linkedFlood)
    : null;
  const linkedDetourDir = linkedEvents[0]?.links[0]?.detourDirection;
  return linkedDetourDir === "REVERSE" ||
    linkedMeta?.directionCode === "B_TO_A" ||
    detour.direction_mode === "REVERSE_ONLY"
    ? "REVERSE"
    : "FORWARD";
}

/** ดึงพิกัดจุดเริ่มต้น A และจุดสิ้นสุด B สำหรับหมุดภาพทางเข้า (คงลำดับพิกัด [lon, lat] จาก fwdCoords) */
export function resolveDetourPhotoPointCoords(
  detour: DetourRoute,
  fwdCoords: [number, number][]
) {
  const resolveEndpoint = (lat: number, lon: number, photo: NonNullable<DetourRoute["detour_meta"]>["start_point_photo"], fallback?: [number, number]) =>
    Number.isFinite(lat) && Number.isFinite(lon) && lat !== 0 && lon !== 0 &&
      Math.abs(lat) <= 90 && Math.abs(lon) <= 180
      ? { lat, lon }
      : resolveDetourPointPinCoord(photo, fallback?.[1] ?? NaN, fallback?.[0] ?? NaN);
  return {
    start: resolveEndpoint(detour.lat_start, detour.lon_start, detour.detour_meta?.start_point_photo, fwdCoords[0]),
    end: resolveEndpoint(detour.lat_end, detour.lon_end, detour.detour_meta?.end_point_photo, fwdCoords[fwdCoords.length - 1]),
  };
}

function markerHex(color: string, fallback: string) {
  return /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

/** สร้างสเปกไอคอนสัญลักษณ์เส้นทางเลี่ยงกึ่งกลางแนวเส้น */
export function buildDetourSymbolIconSpec(dColor: string): DivIconSpec {
  return {
    html: `<div class="doh-route-symbol doh-type-detour" style="--map-detour-pin-fallback:${markerHex(dColor, TRAFFIC_ACCENT.amber)}"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19V9a4 4 0 0 1 4-4h9"/><path d="m15 2 3 3-3 3"/><path d="M9 19h10"/><path d="m16 16 3 3-3 3"/></svg></div>`,
    className: "doh-detour-symbol",
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  };
}

/** สร้างสเปกไอคอนป้ายกล้องจุดเริ่มต้น A / จุดสิ้นสุด B ของทางเลี่ยง */
export function buildDetourPhotoBadgeSpec(
  point: "START" | "END",
  variant: "COMPACT" | "FULL" = "FULL",
  isFocusEndpoint = false
): DivIconSpec {
  const compact = variant === "COMPACT";
  const size = compact ? 22 : 30;
  const label = compact ? "" : `<span>${point === "START" ? "A" : "B"}</span>`;
  if (point === "START") {
    return {
      html: `<div class="doh-detour-photo-badge" style="width:${size}px;height:${size}px;border-radius:999px;background:#064e3b;color:#a7f3d0;border:2px solid #10b981;display:flex;align-items:center;justify-content:center;gap:${compact ? 0 : 2}px;font-weight:900;font-size:${compact ? 11 : 10}px;box-shadow:0 3px 10px rgba(0,0,0,0.6)"><span>📷</span>${label}</div>`,
      className: `doh-detour-photo-point doh-detour-photo-start${isFocusEndpoint ? " hdms-focus-endpoint" : ""}`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
    };
  }
  return {
    html: `<div class="doh-detour-photo-badge" style="width:${size}px;height:${size}px;border-radius:999px;background:#0c4a6e;color:#bae6fd;border:2px solid #38bdf8;display:flex;align-items:center;justify-content:center;gap:${compact ? 0 : 2}px;font-weight:900;font-size:${compact ? 11 : 10}px;box-shadow:0 3px 10px rgba(0,0,0,0.6)"><span>📷</span>${label}</div>`,
    className: `doh-detour-photo-point doh-detour-photo-end${isFocusEndpoint ? " hdms-focus-endpoint" : ""}`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  };
}

/** Anchor a flood icon to its recorded line, or the explicitly recorded start. */
export function resolveFloodIncidentAnchor(flood: FloodRoute) {
  return floodIncidentAnchor(parseRouteCoordinates(flood.coordinates_json), flood.lon_start, flood.lat_start);
}

/** แปลงรายการจุดน้ำท่วมที่แสดงผลเป็นข้อมูลสำหรับปักหมุด (คงค่า UNKNOWN โดยไม่เดาทิศทาง) */
export function buildFloodMarkerCandidates(visibleFloods: FloodRoute[]): FloodMarkerCandidate[] {
  return visibleFloods.flatMap((flood) => {
    const anchor = resolveFloodIncidentAnchor(flood);
    if (!anchor) return [];
    const [lat, lon] = anchor.position;

    const meta = flood.direction_meta;
    const trafficDetail = meta?.trafficStatusDetail;
    const waterKnown = resolveFloodWaterReading(meta, flood.water_level_cm).known;
    const levelText = waterKnown ? `${flood.water_level_cm} ซม.` : "รอวัดระดับน้ำ";

    const presentation = getTrafficPresentation(
      flood.traffic_status,
      flood.water_level_cm ?? 0,
      trafficDetail
    );
    const zIndex = FLOOD_PIN_Z_INDEX[presentation.color];
    const capsuleClass = presentation.capsuleClass;
    const statusLabel = presentation.label;

    // Never guess a missing direction as two-way: unknown stays UNKNOWN.
    const dirCode =
      meta?.directionCode ||
      (flood.road_side === "LEFT"
        ? "A_TO_B"
        : flood.road_side === "RIGHT"
          ? "B_TO_A"
          : flood.road_side === "BOTH"
            ? "BOTH"
            : "UNKNOWN");
    const sideBadge =
      dirCode === "A_TO_B"
        ? " [ขาไป]"
        : dirCode === "B_TO_A"
          ? " [ขากลับ]"
          : flood.road_side === "LEFT"
            ? " [ซ้าย]"
            : flood.road_side === "RIGHT"
              ? " [ขวา]"
              : "";

    return [{
      flood,
      lat,
      lon,
      recordedStart: anchor.recordedStart,
      dirCode,
      zIndex,
      capsuleClass,
      statusLabel,
      sideBadge,
      levelText,
    }];
  });
}

const floodWaveSymbol = `<span class="doh-type-flood-wave" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" focusable="false"><path data-flood-type-glyph="wave" d="${FLOOD_WAVE_PATH}"/></svg></span>`;

/** สร้างสเปกไอคอนหมุดน้ำท่วม 3 ระดับตามค่าซูม (Far / Mid / Near) */
export function buildZoomAdaptiveFloodPinSpec(
  item: FloodPinPresentation,
  currentZoom: number,
  fColor: string
): DivIconSpec {
  // Encode only a safe CSS color on the badge; its text label is still exposed.
  const accent = markerHex(fColor, TRAFFIC_ACCENT.slate);
  const waveBadge = floodWaveSymbol;
  // The default map viewport is zoom 11. Keep that overview uncluttered and
  // progressively disclose the highway number and water level only after zooming in.
  if (currentZoom <= 11) {
    return {
      html: `
        <div class="${item.capsuleClass} doh-type-flood doh-capsule-zoom-far" style="--flood-pin-accent:${accent}" title="ทล.${escapeHtml(item.flood.route_no)}${escapeHtml(item.sideBadge)} - ${escapeHtml(item.statusLabel)}">
          ${waveBadge}
        </div>
      `,
      className: "doh-map-capsule-pin",
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    };
  }
  if (currentZoom <= 13) {
    return {
      html: `
        <div class="${item.capsuleClass} doh-type-flood doh-capsule-zoom-mid" style="--flood-pin-accent:${accent}" title="ทล.${escapeHtml(item.flood.route_no)}${escapeHtml(item.sideBadge)} - ${escapeHtml(item.statusLabel)}">
          ${waveBadge}
          <span class="doh-flood-pin-label">ทล.${escapeHtml(item.flood.route_no)}</span>
        </div>
      `,
      className: "doh-map-capsule-pin",
      iconSize: [78, 28],
      iconAnchor: [14, 14],
    };
  }
  const isPending = item.statusLabel === "รอตรวจสอบสถานะ";
  const labelWidth = (isPending ? 226 : 150) + (item.segmentCount === undefined ? 0 : 48);
  return {
    html: `
      <div class="${item.capsuleClass} doh-type-flood doh-capsule-zoom-near" style="--flood-pin-accent:${accent}" title="ทล.${escapeHtml(item.flood.route_no)}${escapeHtml(item.sideBadge)} - ${escapeHtml(item.statusLabel)}">
        ${waveBadge}
        <span class="doh-flood-pin-label">
          <span>ทล.${escapeHtml(item.flood.route_no)}</span>
          ${item.segmentCount === undefined ? "" : `<span>${escapeHtml(item.segmentCount)} ช่วง</span>`}
          <span class="opacity-95 font-mono text-[11px]">· ${escapeHtml(item.levelText)}</span>
          ${isPending ? '<span class="bg-black/25 px-1.5 py-0.5 rounded text-[10px] font-bold">รอตรวจสอบ</span>' : ""}
        </span>
      </div>
    `,
    className: "doh-map-capsule-pin",
    iconSize: [labelWidth, 28],
    iconAnchor: [14, 14],
  };
}
