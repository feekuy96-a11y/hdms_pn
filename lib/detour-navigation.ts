import { DetourRoute, FloodRoute } from "@/db/default-data";
import { resolveDetourPhotoPointCoords } from "./detour-saved-pins";
import { detectClosedRoadConflicts, selectRouteCornerWaypoints } from "./gis-utils";

export interface DetourNavResult {
  url: string | null;
  isValid: boolean;
  source: "APPROVED_URL" | "GENERATED_WAYPOINTS" | "UNVERIFIED";
  warning?: string;
  disclaimer?: string;
  origin?: [number, number];
  destination?: [number, number];
  waypointsCount?: number;
}

/**
 * คัดเลือกจุดหักเลี้ยวสำคัญ (Waypoints) จากพิกัด เพื่อส่งให้ Google Maps URL (ไม่เกิน maxCount จุด)
 */
export function sampleWaypointsForGoogleMaps(
  coords: [number, number][],
  maxCount: number = 8
): [number, number][] {
  return selectRouteCornerWaypoints(coords, maxCount);
}

/**
 * ถอดรหัส Coordinates JSON
 */
function parseCoords(val: string | [number, number][] | undefined): [number, number][] {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * ตรวจสอบความถูกต้องของพิกัด Lat/Lon
 */
function isValidCoord(lat: any, lon: any): boolean {
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    !isNaN(lat) &&
    !isNaN(lon) &&
    lat >= 5 &&
    lat <= 21 &&
    lon >= 97 &&
    lon <= 106
  );
}

// About a metre in this service area, allowing only normal coordinate rounding.
function sameAnchor(left: [number, number], right: [number, number]): boolean {
  return Math.abs(left[0] - right[0]) <= 0.00001 &&
    Math.abs(left[1] - right[1]) <= 0.00001;
}

function parseNavigationAnchor(value: string | null): [number, number] | null {
  if (!value || !/^\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*$/.test(value)) return null;
  const [lat, lon] = value.split(",").map(Number);
  return isValidCoord(lat, lon) ? [lat, lon] : null;
}

function matchApprovedNavigationAnchors(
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

export function readDetourManualNavigationLink(
  meta: DetourRoute["detour_meta"],
  direction: "FORWARD" | "REVERSE",
): string {
  const raw = direction === "REVERSE"
    ? meta?.google_maps_url_reverse
    : meta?.google_maps_url_forward ?? meta?.google_maps_url;
  return typeof raw === "string" ? raw.trim() : "";
}

export function writeDetourManualNavigationLinks(
  meta: NonNullable<DetourRoute["detour_meta"]>,
  forward: string,
  reverse: string,
): void {
  if (forward.trim()) {
    meta.google_maps_url_forward = forward.trim();
    meta.google_maps_url = forward.trim();
  } else {
    delete meta.google_maps_url_forward;
    delete meta.google_maps_url;
  }
  if (reverse.trim()) meta.google_maps_url_reverse = reverse.trim();
  else delete meta.google_maps_url_reverse;
}

function requiresDedicatedReverse(meta: DetourRoute["detour_meta"]): boolean {
  return meta?.carriageway_type === "ASYMMETRIC_DETOUR" ||
    meta?.carriageway_type === "DUAL_CARRIAGEWAY" || meta?.is_asymmetric === true;
}

export function validateChangedDetourManualNavigationLinks(
  route: Pick<DetourRoute, "lat_start" | "lon_start" | "lat_end" | "lon_end" | "reverse_coordinates_json" | "direction_mode" | "detour_meta"> &
    Partial<Pick<DetourRoute, "coordinates_json">>,
  previous: DetourRoute["detour_meta"],
  forward: string,
  reverse: string,
): string | null {
  const { start, end } = resolveDetourPhotoPointCoords(route, parseCoords(route.coordinates_json));
  const A: [number, number] = [start.lat, start.lon];
  const B: [number, number] = [end.lat, end.lon];
  const alternate = parseCoords(route.reverse_coordinates_json);
  const reverseStart: [number, number] = alternate.length >= 2 ? [alternate[0][1], alternate[0][0]] : B;
  const reverseEnd: [number, number] = alternate.length >= 2
    ? [alternate[alternate.length - 1][1], alternate[alternate.length - 1][0]] : A;
  for (const direction of ["FORWARD", "REVERSE"] as const) {
    const isReverse = direction === "REVERSE";
    const value = (isReverse ? reverse : forward).trim();
    if (!value || value === readDetourManualNavigationLink(previous, direction)) continue;
    const label = isReverse ? "ขากลับ (B → A)" : "ขาไป (A → B)";
    if (route.direction_mode === (isReverse ? "FORWARD_ONLY" : "REVERSE_ONLY")) {
      return `เส้นทางนี้ไม่ได้เปิดใช้งาน${label} กรุณาเว้นช่องลิงก์ทิศนี้ไว้`;
    }
    if (isReverse && requiresDedicatedReverse(route.detour_meta) && alternate.length < 2) {
      return "กรุณาตรวจแนวเส้นขากลับ (B → A) สำหรับทางเลี่ยงสองแนวก่อนกำหนดลิงก์";
    }
    const start = isReverse ? reverseStart : A;
    const end = isReverse ? reverseEnd : B;
    if (sameAnchor(start, end) || !matchApprovedNavigationAnchors(value, start, end)) {
      return `ลิงก์ Google Maps ${label} ต้องเป็นลิงก์เส้นทางแบบเต็ม (api=1) ที่มีพิกัดต้นทางและปลายทางตรงตามทิศนี้ หรือเว้นว่างเพื่อใช้ลิงก์อัตโนมัติ`;
    }
  }
  return null;
}

/**
 * สถาปัตยกรรม Google Maps Detour Navigation 5 ขั้นตอน (Single Source of Truth)
 */
export function resolveDetourGoogleMapsNavigation(
  detour: DetourRoute | null | undefined,
  direction: "FORWARD" | "REVERSE" = "FORWARD",
  floodRoutes: FloodRoute[] = []
): DetourNavResult {
  if (!detour) {
    return {
      url: null,
      isValid: false,
      source: "UNVERIFIED",
      warning: "ไม่พบข้อมูลเส้นทางเลี่ยง",
    };
  }

  const meta = detour.detour_meta || {};

  // ขั้นที่ 2: ตรวจสอบสถานะการอนุมัติและความปลอดภัยของทางเลี่ยงในฐานข้อมูล
  if (detour.is_active === false) {
    return {
      url: null,
      isValid: false,
      source: "UNVERIFIED",
      warning: "เส้นทางเลี่ยงนี้ถูกปิดใช้งานชั่วคราว",
    };
  }

  const dirMode = detour.direction_mode;
  if (!["TWO_WAY", "FORWARD_ONLY", "REVERSE_ONLY"].includes(String(dirMode || ""))) {
    return { url: null, isValid: false, source: "UNVERIFIED", warning: "ยังไม่ได้ยืนยันทิศทางเดินรถ กรุณาติดต่อเจ้าหน้าที่ก่อนใช้นำทาง" };
  }
  if (direction === "REVERSE" && dirMode === "FORWARD_ONLY") {
    return {
      url: null,
      isValid: false,
      source: "UNVERIFIED",
      warning: "เส้นทางเลี่ยงนี้อนุญาตเฉพาะขาไป (A → B) เท่านั้น",
    };
  }
  if (direction === "FORWARD" && dirMode === "REVERSE_ONLY") {
    return {
      url: null,
      isValid: false,
      source: "UNVERIFIED",
      warning: "เส้นทางเลี่ยงนี้อนุญาตเฉพาะขากลับ (B → A) เท่านั้น",
    };
  }

  const forwardCoords = parseCoords(detour.coordinates_json);
  const reverseCoords = parseCoords(detour.reverse_coordinates_json);
  if (direction === "REVERSE" && requiresDedicatedReverse(meta) && reverseCoords.length < 2) {
    return {
      url: null,
      isValid: false,
      source: "UNVERIFIED",
      warning: "ยังไม่มีแนวเส้นขากลับที่ยืนยันสำหรับทางเลี่ยงสองแนว ไม่สามารถใช้แนวขาไปแทนได้",
    };
  }

  // Match the same geometry used by the navigation link. An empty array or
  // the string "[]" doesn't provide a dedicated reverse itinerary.
  if (floodRoutes.length > 0) {
    const coords = direction === "REVERSE"
      ? reverseCoords.length >= 2 ? reverseCoords : [...forwardCoords].reverse()
      : forwardCoords;
    if (detectClosedRoadConflicts(coords, floodRoutes, direction).length > 0) {
      return {
        url: null,
        isValid: false,
        source: "UNVERIFIED",
        warning: "เส้นทางเลี่ยงนี้ตัดผ่านช่วงน้ำท่วมที่ปิดการจราจร (CLOSED) ไม่ปลอดภัยสำหรับการสัญจร",
      };
    }
  }

  // Use the same physical A/B anchors as the map; a recorded dedicated reverse line still owns its endpoints.
  const { start, end } = resolveDetourPhotoPointCoords(detour, forwardCoords);
  const A: [number, number] = [start.lat, start.lon];
  const B: [number, number] = [end.lat, end.lon];
  let origin: [number, number];
  let destination: [number, number];
  let waypoints: [number, number][] = [];
  const manualWaypointsForward = parseCoords(meta.waypoints_json);
  const manualWaypointsReverse = parseCoords(detour.reverse_waypoints_json);

  if (direction === "FORWARD") {
    origin = A;
    destination = B;

    if (manualWaypointsForward.length > 0) {
      waypoints = manualWaypointsForward.slice(0, 8);
    } else if (forwardCoords.length > 2) {
      waypoints = sampleWaypointsForGoogleMaps(forwardCoords, 8);
    }
  } else {
    // REVERSE (B -> A)
    if (reverseCoords.length >= 2) {
      origin = [reverseCoords[0][1], reverseCoords[0][0]];
      destination = [
        reverseCoords[reverseCoords.length - 1][1],
        reverseCoords[reverseCoords.length - 1][0],
      ];
      if (manualWaypointsReverse.length > 0) {
        waypoints = manualWaypointsReverse.slice(0, 8);
      } else {
        waypoints = sampleWaypointsForGoogleMaps(reverseCoords, 8);
      }
    } else {
      origin = B;
      destination = A;
      if (manualWaypointsForward.length > 0) {
        waypoints = [...manualWaypointsForward].reverse().slice(0, 8);
      } else if (forwardCoords.length > 2) {
        waypoints = sampleWaypointsForGoogleMaps([...forwardCoords].reverse(), 8);
      }
    }
  }

  // ขั้นที่ 4: มาตรการป้องกันเมื่อข้อมูลไม่ครบหรือไม่ผ่านการตรวจสอบ
  if (!isValidCoord(origin[0], origin[1]) || !isValidCoord(destination[0], destination[1])) {
    return {
      url: null,
      isValid: false,
      source: "UNVERIFIED",
      warning: "ข้อมูลพิกัดเริ่มต้นหรือสิ้นสุดของเส้นทางเลี่ยงไม่สมบูรณ์ ไม่สามารถสร้างเส้นทางนำทางได้",
    };
  }

  if (sameAnchor(origin, destination)) {
    return {
      url: null,
      isValid: false,
      source: "UNVERIFIED",
      warning: "พิกัดเริ่มต้นและสิ้นสุดซ้ำกัน ยังไม่สามารถยืนยันเส้นทางนำทางได้",
    };
  }

  // Stored links must match the direction-specific recorded pins before use.
  // In particular, a trusted Google domain does not validate a short link's trip.
  const approved = matchApprovedNavigationAnchors(
    readDetourManualNavigationLink(meta, direction),
    origin, destination,
  );
  if (approved) {
    return { url: approved, isValid: true, source: "APPROVED_URL", origin, destination,
      disclaimer: "ใช้พิกัดต้นทางและปลายทางตามแนวที่บันทึกไว้ Google Maps อาจคำนวณถนนบางช่วงต่างจากแผนที่ HDMS" };
  }

  // สร้าง Google Maps URL พร้อม Waypoints
  // หมายเหตุ: Coordinates ใน GeoJSON เป็น [lon, lat] แต่ Google Maps ใช้ lat,lon
  const originStr = `${origin[0]},${origin[1]}`;
  const destStr = `${destination[0]},${destination[1]}`;

  let waypointsParam = "";
  if (waypoints.length > 0) {
    const formattedWp = waypoints
      .map((pt) => {
        // ตรวจสอบว่าพอยต์เป็น [lat, lon] หรือ [lon, lat]
        const lat = pt[0] <= 21 && pt[0] >= 5 ? pt[0] : pt[1];
        const lon = pt[1] >= 97 && pt[1] <= 106 ? pt[1] : pt[0];
        return `${lat},${lon}`;
      })
      .filter((s) => s !== originStr && s !== destStr);

    if (formattedWp.length > 0) {
      waypointsParam = `&waypoints=${encodeURIComponent(formattedWp.join("|"))}`;
    }
  }

  const generatedUrl = `https://www.google.com/maps/dir/?api=1&origin=${originStr}&destination=${destStr}${waypointsParam}&travelmode=driving`;

  // ขั้นที่ 5: แหล่งข้อมูลเดียวกัน + ข้อความชี้แจงข้อจำกัด
  return {
    url: generatedUrl,
    isValid: true,
    source: "GENERATED_WAYPOINTS",
    origin,
    destination,
    waypointsCount: waypoints.length,
    disclaimer:
      "หมายเหตุ: Google Maps คำนวณเส้นทางระหว่างจุดผ่านทางอัตโนมัติ อาจมีบางช่วงแตกต่างจากแนวเส้นโครงข่ายบนแผนที่ GIS โปรดสังเกตป้ายแนะนำทางเลี่ยงของแขวงทางหลวงปัตตานีเป็นสำคัญ",
  };
}

/**
 * Traffic Status Presentation มาตรฐานชุดเดียวสำหรับทั้งระบบ (ครบ 5 สถานะ + รอตรวจสอบ)
 */
export interface UnifiedTrafficStatus {
  key: "PASSABLE" | "LIGHT_VEHICLES_ONLY" | "ONE_LANE" | "WARNING" | "CLOSED" | "PENDING_VERIFICATION";
  label: string;
  detail: string;
  icon: string;
  color: "emerald" | "sky" | "amber" | "orange" | "red" | "slate";
  hex: string;
  capsuleClass: string;
  badgeClass: string;
  popupBadgeClass: string;
}

export function getUnifiedTrafficStatus(
  status: string | undefined,
  waterLevelCm: number = 0,
  detailedStatus?: string
): UnifiedTrafficStatus {
  if (detailedStatus === "PENDING_VERIFICATION" || status === "PENDING_VERIFICATION") {
    return {
      key: "PENDING_VERIFICATION",
      label: "รอตรวจสอบสถานะ",
      detail: "เจ้าหน้าที่อยู่ระหว่างตรวจสอบสถานการณ์หน้างาน",
      icon: "⏳",
      color: "slate",
      hex: "#64748b",
      capsuleClass: "doh-capsule-slate",
      badgeClass: "bg-slate-900/80 text-slate-300 border border-slate-600/50",
      popupBadgeClass: "bg-slate-900 text-slate-300 border-slate-700",
    };
  }

  if (detailedStatus === "NO_SMALL_VEHICLES") {
    return {
      key: "WARNING",
      label: "รถเล็กไม่สามารถผ่านได้",
      detail: `ระดับน้ำ ${waterLevelCm} ซม. รถเล็กผ่านไม่ได้ รถใหญ่ผ่านได้`,
      icon: "⚠️",
      color: "orange",
      hex: "#f97316",
      capsuleClass: "doh-capsule-orange",
      badgeClass: "bg-orange-950/80 text-orange-200 border border-orange-500/50",
      popupBadgeClass: "bg-orange-950 text-orange-300 border-orange-500/60",
    };
  }

  switch (status) {
    case "CLOSED":
      return {
        key: "CLOSED",
        label: "ผ่านไม่ได้",
        detail: "การจราจรผ่านไม่ได้ ปิดเส้นทางเด็ดขาด รถทุกชนิดผ่านไม่ได้",
        icon: "⛔",
        color: "red",
        hex: "#dc2626",
        capsuleClass: "doh-capsule-red",
        badgeClass: "bg-red-950/80 text-red-300 border border-red-500/50",
        popupBadgeClass: "bg-red-950 text-red-300 border-red-500/60",
      };
    case "LIGHT_VEHICLES_ONLY":
      return {
        key: "LIGHT_VEHICLES_ONLY",
        label: "รถทุกชนิดผ่านได้แต่ไม่สะดวก",
        detail: "รถทุกชนิดผ่านได้แต่ไม่สะดวก / สัญจรด้วยความระมัดระวัง",
        icon: "🚗",
        color: "sky",
        hex: "#0ea5e9",
        capsuleClass: "doh-capsule-sky",
        badgeClass: "bg-sky-950/80 text-sky-300 border border-sky-500/50",
        popupBadgeClass: "bg-sky-950 text-sky-300 border-sky-500/60",
      };
    case "ONE_LANE":
      return {
        key: "ONE_LANE",
        label: "รถเล็กผ่านได้ ๑ ช่องทาง",
        detail: "เปิดการจราจรหนึ่งช่องทาง สัญจรสลับทิศทาง",
        icon: "↔️",
        color: "amber",
        hex: "#f59e0b",
        capsuleClass: "doh-capsule-amber",
        badgeClass: "bg-amber-950/80 text-amber-300 border border-amber-500/50",
        popupBadgeClass: "bg-amber-950 text-amber-300 border-amber-500/60",
      };
    case "WARNING":
      return {
        key: "WARNING",
        label: "รถเล็กไม่สามารถผ่านได้",
        detail: `ระดับน้ำ ${waterLevelCm} ซม. รถเล็กผ่านไม่ได้`,
        icon: "⚠️",
        color: "orange",
        hex: "#f97316",
        capsuleClass: "doh-capsule-orange",
        badgeClass: "bg-orange-950/80 text-orange-200 border border-orange-500/50",
        popupBadgeClass: "bg-orange-950 text-orange-300 border-orange-500/60",
      };
    case "PASSABLE":
      return {
        key: "PASSABLE",
        label: "ผ่านได้ปกติ",
        detail: "การจราจรผ่านได้ตามปกติ",
        icon: "✅",
        color: "emerald",
        hex: "#16a34a",
        capsuleClass: "doh-capsule-emerald",
        badgeClass: "bg-emerald-950/80 text-emerald-300 border border-emerald-500/50",
        popupBadgeClass: "bg-emerald-950 text-emerald-300 border-emerald-500/60",
      };
    default:
      return {
        key: "PENDING_VERIFICATION",
        label: "รอตรวจสอบสถานะ",
        detail: "ไม่พบสถานะการจราจรที่ยืนยันได้",
        icon: "⏳",
        color: "slate",
        hex: "#64748b",
        capsuleClass: "doh-capsule-slate",
        badgeClass: "bg-slate-900/80 text-slate-300 border border-slate-600/50",
        popupBadgeClass: "bg-slate-900 text-slate-300 border-slate-700",
      };
  }
}
