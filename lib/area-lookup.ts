// One place that answers "which ตำบล / อำเภอ / หมู่บ้าน / ถนน is this coordinate in?".
//
// Before this module, two functions answered the same question differently:
//   - getDetailedPattaniAddress  : local boxes -> Nominatim          (used by the advice generator and the map form)
//   - reverseGeocodeTambonAmphoe : Longdo -> Nominatim -> district   (used to name a flood point)
// so the same point could get two different tambons, nothing was cached across a reload, every call went to the
// public Nominatim server straight away (its policy is at most one request per second, and the advice generator
// asked once per route step), and when the network was down every call waited out a 3.5 second timeout.
//
// What this module does:
//   - one answer per point, in the same order for every screen:
//     Google Geocoding proxy (if server key configured) -> Longdo -> Nominatim -> local data
//   - bounded in-memory cache, in-flight de-duplication (no coordinates persist after the page closes),
//     and reuse of a nearby answer (35 m) when only the area name is needed
//   - Nominatim calls are queued at least one second apart, retried once for 429/5xx/timeouts, and after a failure
//     the online sources are skipped for a minute so offline use is not slowed down
//   - an honest confidence level: only an online answer that names the tambon is "high". The local dataset
//     (hand-drawn rectangles for 22 tambons, overlapping each other, plus rough district outlines) is "low" and is
//     never allowed to guess a tambon where two rectangles overlap. Its village names are not used.
// The old public helpers (isPointInPolygon, findPattaniDistrictName, cleanThaiAdminPrefix) live here now and are
// re-exported from lib/gis-utils.ts, so existing imports keep working.

import { proxyReverseGeocodeAction, reverseGeocodeGoogleAction, reverseGeocodeLongdoAction } from "@/app/actions/doh-actions";
import { loadBaseHighwayNetwork, resetBaseHighwayNetworkCache, type SubdistrictDataEntry } from "./gis-data";
import { pointToSegmentDistanceMeters } from "./gis/conflict-detection";

export interface AreaInfo {
  /** Village name without "บ." - only from an online source, "" otherwise. */
  village: string;
  /** Subdistrict (ตำบล) without "ต.". */
  tambon: string;
  /** District (อำเภอ) without "อ.". */
  amphoe: string;
  /** Province without "จ.". */
  province: string;
  /** Road name from the reverse geocoder ("" if unknown). */
  road: string;
  source: "google" | "longdo" | "nominatim" | "local" | "district";
  /** high: online answer naming the tambon · medium: tambon taken from a municipality/town field · low: local data. */
  confidence: "high" | "medium" | "low";
}

export interface ResolveAreaOptions {
  /** The caller needs the road name of exactly this point (a nearby answer would not do). */
  needRoad?: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Name helpers and local data (moved here from lib/gis-utils.ts, same behaviour)
// ---------------------------------------------------------------------------------------------------------------

/** ตัดคำนำหน้าชื่อหน่วยการปกครองไทย (ตำบล, อำเภอ, จังหวัด, เทศบาล ...) ให้กระชับ */
export function cleanThaiAdminPrefix(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(
      /^(เทศบาลตำบล|เทศบาลเมือง|เทศบาลนคร|อบต\.|องค์การบริหารส่วนตำบล|ตำบล|แขวง|อำเภอ|เขต|จังหวัด|หมู่บ้าน|ชุมชน|ต\.|อ\.|จ\.|บ\.|ม\.)\s*/,
      ""
    )
    .trim();
}

export function isPointInPolygon(point: [number, number], polygon: [number, number][]): boolean {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

const PATTANI_AMPHOE_CENTERS = [
  { name: "อ.เมืองปัตตานี", pt: [101.25, 6.868] },
  { name: "อ.หนองจิก", pt: [101.176, 6.852] },
  { name: "อ.โคกโพธิ์", pt: [101.127, 6.723] },
  { name: "อ.ยะหริ่ง", pt: [101.37, 6.865] },
  { name: "อ.ปะนาเระ", pt: [101.493, 6.858] },
  { name: "อ.มายอ", pt: [101.423, 6.745] },
  { name: "อ.ยะรัง", pt: [101.293, 6.758] },
  { name: "อ.สายบุรี", pt: [101.618, 6.702] },
  { name: "อ.ไม้แก่น", pt: [101.675, 6.612] },
  { name: "อ.กะพ้อ", pt: [101.558, 6.575] },
  { name: "อ.ทุ่งยางแดง", pt: [101.468, 6.638] },
  { name: "อ.แม่ลาน", pt: [101.205, 6.65] },
];

/** ค้นหาชื่ออำเภอใน จ.ปัตตานี จากพิกัด (ขอบเขตรูปหลายเหลี่ยมอำเภอของกรมการปกครอง แล้ว fallback ศูนย์กลางอำเภอที่ใกล้ที่สุด) */
export async function findPattaniDistrictName(coord: [number, number]): Promise<string> {
  if (!coord || coord.length < 2) return "จ.ปัตตานี";
  const { districtsGeojson } = await loadBaseHighwayNetwork();
  for (const feat of districtsGeojson.features) {
    const geom = feat.geometry as { type: string; coordinates: any };
    if (geom.type === "Polygon") {
      if (isPointInPolygon(coord, geom.coordinates[0] as [number, number][])) {
        return feat.properties.name;
      }
    } else if (geom.type === "MultiPolygon") {
      for (const poly of geom.coordinates as [number, number][][][]) {
        if (isPointInPolygon(coord, poly[0])) {
          return feat.properties.name;
        }
      }
    }
  }

  let bestDist = Infinity;
  let bestName = "อ.เมืองปัตตานี";
  for (const item of PATTANI_AMPHOE_CENTERS) {
    const d = Math.hypot(coord[0] - item.pt[0], coord[1] - item.pt[1]);
    if (d < bestDist) {
      bestDist = d;
      bestName = item.name;
    }
  }
  return bestName;
}

type AreaPoint = [number, number];
const REVIEW_BAND_METERS = 15;

function detourAreaAt(point: AreaPoint, subdistricts: SubdistrictDataEntry[]): AreaInfo | null {
  const [lon, lat] = point;
  const matches = subdistricts.filter((s) => {
    const [x1, y1, x2, y2] = s.bounds;
    return lon >= x1 && lon <= x2 && lat >= y1 && lat <= y2 &&
      s.polygon && s.polygon.length >= 3 && isPointInPolygon(point, s.polygon);
  });
  if (matches.length !== 1) return null;
  const [{ tambon, amphoe, polygon }] = matches;
  // The reference is simplified. Do not assert a tambon in its review band.
  if (polygon.some((vertex, i) =>
    pointToSegmentDistanceMeters(point, polygon[(i + polygon.length - 1) % polygon.length], vertex) <= REVIEW_BAND_METERS
  )) return null;
  return { village: "", tambon, amphoe, province: "ปัตตานี", road: "", source: "local", confidence: "low" };
}

/** Exact point-in-boundary lookup for detour pins; do not borrow a nearby address. */
export async function resolveDetourPinArea(lon: number, lat: number): Promise<AreaInfo | null> {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  try {
    const { subdistricts } = await loadBaseHighwayNetwork();
    return detourAreaAt([lon, lat], subdistricts);
  } catch {
    return null;
  }
}

function edgeCrossingFractions(a: AreaPoint, b: AreaPoint, c: AreaPoint, d: AreaPoint): number[] {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const ex = d[0] - c[0], ey = d[1] - c[1];
  const qx = c[0] - a[0], qy = c[1] - a[1];
  const cross = dx * ey - dy * ex;
  const epsilon = 1e-12;
  if (Math.abs(cross) > epsilon) {
    const t = (qx * ey - qy * ex) / cross, u = (qx * dy - qy * dx) / cross;
    return t > 0 && t < 1 && u >= -epsilon && u <= 1 + epsilon ? [t] : [];
  }
  if (Math.abs(qx * dy - qy * dx) > epsilon) return [];
  const lenSquared = dx * dx + dy * dy;
  if (!lenSquared) return [];
  return [c, d].map(([x, y]) => ((x - a[0]) * dx + (y - a[1]) * dy) / lenSquared)
    .filter((t) => t > 0 && t < 1);
}

/** Follow the selected line in travel order, retaining unknown and re-entered areas. */
export async function traceDetourRouteAreas(line: AreaPoint[]): Promise<Array<AreaInfo | null>> {
  if (line.length < 2 || line.length > 5_000 ||
      !line.every((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]))) return [null];
  try {
    const { subdistricts } = await loadBaseHighwayNetwork();
    const areas: Array<AreaInfo | null> = [];
    let previous: string | undefined;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      if (a[0] === b[0] && a[1] === b[1]) continue;
      const minX = Math.min(a[0], b[0]), maxX = Math.max(a[0], b[0]);
      const minY = Math.min(a[1], b[1]), maxY = Math.max(a[1], b[1]);
      const nearby = subdistricts.filter(({ bounds: [x1, y1, x2, y2], polygon }) =>
        !!polygon?.length && x1 <= maxX && x2 >= minX && y1 <= maxY && y2 >= minY);
      const cuts = [0, 1];
      for (const { polygon } of nearby) {
        for (let n = 0; n < polygon.length; n++) {
          cuts.push(...edgeCrossingFractions(a, b, polygon[n], polygon[(n + 1) % polygon.length]));
        }
      }
      cuts.sort((x, y) => x - y);
      for (let n = 1; n < cuts.length; n++) {
        if (cuts[n] - cuts[n - 1] <= 1e-8) continue;
        const t = (cuts[n] + cuts[n - 1]) / 2;
        const area = detourAreaAt([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], nearby);
        const key = area ? `${area.tambon}|${area.amphoe}` : "?";
        if (key !== previous) {
          areas.push(area);
          previous = key;
          if (areas.length > 80) return [null];
        }
      }
    }
    return areas.length > 0 ? areas : [null];
  } catch {
    return [null];
  }
}

/**
 * Local offline lookup using real DOPA 115 subdistrict polygons (bounding-box pre-filter -> Point-in-Polygon).
 * Falls back to the nearest subdistrict center inside the resolved district for coastal/river-bridge points.
 */
export async function localArea(lon: number, lat: number): Promise<AreaInfo> {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    return {
      village: "",
      tambon: "",
      amphoe: "",
      province: "ปัตตานี",
      road: "",
      source: "district",
      confidence: "low",
    };
  }

  const { subdistricts } = await loadBaseHighwayNetwork();
  for (const s of subdistricts) {
    const [minX, minY, maxX, maxY] = s.bounds;
    if (lon < minX || lon > maxX || lat < minY || lat > maxY) continue;
    if (s.polygon && s.polygon.length >= 3 && isPointInPolygon([lon, lat], s.polygon)) {
      return {
        village: s.village || "",
        tambon: s.tambon,
        amphoe: s.amphoe,
        province: "ปัตตานี",
        road: "",
        source: "local",
        confidence: "low",
      };
    }
  }

  const district = cleanThaiAdminPrefix(await findPattaniDistrictName([lon, lat])) || "เมืองปัตตานี";
  const districtSubdistricts = subdistricts.filter((s) => s.amphoe === district);
  const pool = districtSubdistricts.length > 0 ? districtSubdistricts : subdistricts;

  let bestDist = Infinity;
  let best = pool[0];
  for (const s of pool) {
    const cx = s.center ? s.center[0] : (s.bounds[0] + s.bounds[2]) / 2;
    const cy = s.center ? s.center[1] : (s.bounds[1] + s.bounds[3]) / 2;
    const d = Math.hypot(lon - cx, lat - cy);
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }

  return {
    village: best?.village || "",
    tambon: best?.tambon || "",
    amphoe: best?.amphoe || district,
    province: "ปัตตานี",
    road: "",
    source: "district",
    confidence: "low",
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Online lookup
// ---------------------------------------------------------------------------------------------------------------

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LOCAL_ANSWER_TTL_MS = 2 * 60 * 1000;
const MEMORY_MAX_ENTRIES = 300;
const NEARBY_REUSE_METERS = 35;
const NOMINATIM_MIN_GAP_MS = 1000;
const NOMINATIM_TIMEOUT_MS = 3500;
const LONGDO_TIMEOUT_MS = 3000;
const RETRY_DELAY_MS = 1500;
const BREAKER_MS = 60 * 1000;
const RATE_LIMIT_BREAKER_MS = 120 * 1000;
const UNCONFIGURED_COOLDOWN_MS = 5 * 60 * 1000;
const NON_TAMBON_TOWN_LABELS = new Set([
  "ปัตตานี",
  "เมืองปัตตานี",
  "หนองจิก",
  "ยะหริ่ง",
  "สายบุรี",
  "ทุ่งยางแดง",
  "กะพ้อ",
  "ไม้แก่น",
]);

const memory = new Map<string, { at: number; ttl: number; info: AreaInfo }>();
const inflight = new Map<string, Promise<AreaInfo>>();
const recent: Array<{ lon: number; lat: number; info: AreaInfo }> = [];
let nominatimQueue: Promise<unknown> = Promise.resolve();
let lastNominatimAt = 0;
let nominatimDownUntil = 0;
let edgeNominatimDownUntil = 0;
let longdoDownUntil = 0;
let edgeLongdoDownUntil = 0;
let longdoGeoConfirmed = false;
let longdoGeoProbePromise: Promise<void> | null = null;
let googleDownUntil = 0;
let googleGeoConfirmed = false;
let googleGeoProbePromise: Promise<void> | null = null;

/** Clears caches and counters (tests, or after the data source changes). */
export function resetAreaLookup() {
  resetBaseHighwayNetworkCache();
  memory.clear();
  inflight.clear();
  recent.length = 0;
  nominatimQueue = Promise.resolve();
  lastNominatimAt = 0;
  nominatimDownUntil = 0;
  edgeNominatimDownUntil = 0;
  longdoDownUntil = 0;
  edgeLongdoDownUntil = 0;
  longdoGeoConfirmed = false;
  longdoGeoProbePromise = null;
  googleDownUntil = 0;
  googleGeoConfirmed = false;
  googleGeoProbePromise = null;

}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const cacheKey = (lon: number, lat: number) => `${lon.toFixed(4)},${lat.toFixed(4)}`;

function metersBetween(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const dx = (lon2 - lon1) * 111320 * Math.cos((lat1 * Math.PI) / 180);
  const dy = (lat2 - lat1) * 110574;
  return Math.hypot(dx, dy);
}

function rememberArea(key: string, info: AreaInfo, ttl: number) {
  memory.delete(key);
  memory.set(key, { at: Date.now(), ttl, info });
  if (memory.size > MEMORY_MAX_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest !== undefined) memory.delete(oldest);
  }
}

// A plain shape (not a discriminated union): this project compiles with strict mode off, where narrowing on `ok`
// does not work.
interface FetchResult {
  ok: boolean;
  data?: any;
  retryable?: boolean;
  rateLimited?: boolean;
}

async function getJson(url: string, timeoutMs: number): Promise<FetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (response.status === 429) return { ok: false, retryable: true, rateLimited: true };
    if (response.status >= 500) return { ok: false, retryable: true, rateLimited: false };
    if (!response.ok) return { ok: false, retryable: false, rateLimited: false };
    const data = await response.json().catch(() => null);
    return data ? { ok: true, data } : { ok: false, retryable: false, rateLimited: false };
  } catch {
    return { ok: false, retryable: true, rateLimited: false };
  } finally {
    clearTimeout(timer);
  }
}

function enqueueNominatim<T>(task: () => Promise<T>): Promise<T> {
  const run = nominatimQueue.then(task, task);
  nominatimQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function formatLongdoArea(data: { subdistrict?: unknown; district?: unknown; province?: unknown; road?: unknown } | null | undefined): Partial<AreaInfo> | null {
  if (!data) return null;
  const tambon = cleanThaiAdminPrefix(typeof data.subdistrict === "string" ? data.subdistrict : undefined);
  const amphoe = cleanThaiAdminPrefix(typeof data.district === "string" ? data.district : undefined);
  if (!tambon && !amphoe) return null;
  return {
    village: "",
    tambon,
    amphoe,
    province: cleanThaiAdminPrefix(typeof data.province === "string" ? data.province : undefined) || "ปัตตานี",
    road: typeof data.road === "string" ? data.road.trim() : "",
    source: "longdo",
    confidence: tambon ? "high" : "medium",
  };
}

async function queryLongdoViaEdge(lon: number, lat: number): Promise<{ handled: boolean; area: Partial<AreaInfo> | null }> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
    return { handled: false, area: null };
  }
  if (Date.now() < edgeLongdoDownUntil) return { handled: false, area: null };

  if (!longdoGeoConfirmed && longdoGeoProbePromise) {
    await longdoGeoProbePromise;
    if (!longdoGeoConfirmed || Date.now() < edgeLongdoDownUntil) return { handled: false, area: null };
  }

  let resolveProbe: (() => void) | null = null;
  if (!longdoGeoConfirmed && !longdoGeoProbePromise) {
    longdoGeoProbePromise = new Promise<void>((resolve) => {
      resolveProbe = resolve;
    });
  }

  try {
    const res = await reverseGeocodeLongdoAction(lon, lat);
    if (!res || !res.configured) {
      longdoGeoConfirmed = false;
      edgeLongdoDownUntil = Date.now() + UNCONFIGURED_COOLDOWN_MS;
      return { handled: false, area: null };
    }
    longdoGeoConfirmed = true;
    if (!res.available) {
      edgeLongdoDownUntil = Date.now() + (res.status === 429 ? RATE_LIMIT_BREAKER_MS : BREAKER_MS);
      return { handled: false, area: null };
    }
    if (!res.found) return { handled: true, area: null };
    return { handled: true, area: formatLongdoArea(res) };
  } catch {
    edgeLongdoDownUntil = Date.now() + BREAKER_MS;
    return { handled: false, area: null };
  } finally {
    if (resolveProbe) {
      longdoGeoProbePromise = null;
      resolveProbe();
    }
  }
}

async function queryLongdo(lon: number, lat: number, key: string): Promise<Partial<AreaInfo> | null> {
  const url = `https://api.longdo.com/map/services/address?lon=${lon}&lat=${lat}&key=${encodeURIComponent(key)}`;
  const result = await getJson(url, LONGDO_TIMEOUT_MS);
  if (!result.ok) {
    // A temporary failure pauses Longdo for a minute; a rejected request (for example a wrong or expired key) for ten.
    longdoDownUntil = Date.now() + (result.retryable ? BREAKER_MS : 10 * 60 * 1000);
    return null;
  }
  return formatLongdoArea(result.data);
}

async function resolveLongdoArea(lon: number, lat: number): Promise<Partial<AreaInfo> | null> {
  const edge = await queryLongdoViaEdge(lon, lat);
  if (edge.handled) return edge.area;

  const longdoKey = process.env.NEXT_PUBLIC_LONGDO_MAP_KEY;
  if (longdoKey && Date.now() >= longdoDownUntil) {
    return queryLongdo(lon, lat, longdoKey);
  }
  return null;
}

function parseNominatimAddress(addr: Record<string, any>): Partial<AreaInfo> | null {
  const village = cleanThaiAdminPrefix(addr.village || addr.hamlet || addr.neighbourhood);
  // Fields that name a ตำบล are trusted more than a municipality/town name, which only often equals it.
  const strongTambon = cleanThaiAdminPrefix(addr.subdistrict || addr.suburb);
  const rawWeakTambon = cleanThaiAdminPrefix(addr.municipality || addr.town || addr.city_district);
  const weakTambon = NON_TAMBON_TOWN_LABELS.has(rawWeakTambon) ? "" : rawWeakTambon;
  const tambon = strongTambon || weakTambon;
  const amphoe = cleanThaiAdminPrefix(addr.district || addr.county || addr.city_district || addr.city);
  if (!tambon && !amphoe && !village && !addr.road) return null;
  return {
    village,
    tambon,
    amphoe,
    province: cleanThaiAdminPrefix(addr.state || addr.province) || "ปัตตานี",
    road: typeof addr.road === "string" ? addr.road : "",
    source: "nominatim",
    confidence: strongTambon ? "high" : tambon ? "medium" : "low",
  };
}

async function queryNominatim(lon: number, lat: number): Promise<Partial<AreaInfo> | null> {
  if (Date.now() < nominatimDownUntil) return null;

  // Prefer Edge Function proxy first so Nominatim receives a valid server-side User-Agent.
  const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supaKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (supaUrl && supaKey && Date.now() >= edgeNominatimDownUntil) {
    try {
      const edgeRes = await proxyReverseGeocodeAction(lon, lat);
      if (edgeRes?.available) {
        if (edgeRes.found && edgeRes.address) {
          return parseNominatimAddress(edgeRes.address);
        }
        return null;
      }
      edgeNominatimDownUntil = Date.now() + (edgeRes?.status === 403 ? UNCONFIGURED_COOLDOWN_MS : BREAKER_MS);
    } catch {
      edgeNominatimDownUntil = Date.now() + BREAKER_MS;
    }
  }

  // Fallback: direct browser Nominatim when Edge proxy is unavailable.
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=th&zoom=18`;

  const result = await enqueueNominatim(async () => {
    let last: FetchResult = { ok: false, retryable: true, rateLimited: false };
    for (let attempt = 0; attempt < 2; attempt++) {
      const wait = lastNominatimAt + NOMINATIM_MIN_GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      lastNominatimAt = Date.now();
      last = await getJson(url, NOMINATIM_TIMEOUT_MS);
      if (last.ok || !last.retryable) return last;
      if (attempt === 0) await sleep(RETRY_DELAY_MS + Math.floor(Math.random() * 400));
    }
    return last;
  });

  if (!result.ok) {
    if (result.retryable) nominatimDownUntil = Date.now() + (result.rateLimited ? RATE_LIMIT_BREAKER_MS : BREAKER_MS);
    return null;
  }

  return parseNominatimAddress(result.data?.address || {});
}

async function queryGoogleGeocode(lon: number, lat: number): Promise<Partial<AreaInfo> | null> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
    return null;
  }
  if (Date.now() < googleDownUntil) return null;

  if (!googleGeoConfirmed && googleGeoProbePromise) {
    await googleGeoProbePromise;
    if (!googleGeoConfirmed || Date.now() < googleDownUntil) return null;
  }

  let resolveProbe: (() => void) | null = null;
  if (!googleGeoConfirmed && !googleGeoProbePromise) {
    googleGeoProbePromise = new Promise<void>((resolve) => {
      resolveProbe = resolve;
    });
  }

  try {
    const res = await reverseGeocodeGoogleAction(lon, lat);
    if (!res || !res.configured) {
      googleGeoConfirmed = false;
      googleDownUntil = Date.now() + UNCONFIGURED_COOLDOWN_MS;
      return null;
    }
    googleGeoConfirmed = true;
    if (!res.available) {
      googleDownUntil = Date.now() + (res.status === 429 ? RATE_LIMIT_BREAKER_MS : BREAKER_MS);
      return null;
    }
    if (!res.found) return null;
    const tambon = cleanThaiAdminPrefix(res.subdistrict);
    const amphoe = cleanThaiAdminPrefix(res.district);
    const village = cleanThaiAdminPrefix(res.village);
    const province = cleanThaiAdminPrefix(res.province) || "ปัตตานี";
    const road = typeof res.road === "string" ? res.road.trim() : "";
    if (!tambon && !amphoe && !village && !road) return null;
    return {
      village,
      tambon,
      amphoe,
      province,
      road,
      source: "google",
      confidence: tambon ? "high" : amphoe ? "medium" : "low",
    };
  } catch {
    googleDownUntil = Date.now() + BREAKER_MS;
    return null;
  } finally {
    if (resolveProbe) {
      googleGeoProbePromise = null;
      resolveProbe();
    }
  }
}

async function resolveOnline(lon: number, lat: number): Promise<AreaInfo | null> {
  const local = await localArea(lon, lat);
  const merge = (online: Partial<AreaInfo>): AreaInfo => {
    const tambonFromLocal = !online.tambon && local.tambon && (!online.amphoe || online.amphoe === local.amphoe);
    return {
      village: online.village || "",
      tambon: online.tambon || (tambonFromLocal ? local.tambon : ""),
      amphoe: online.amphoe || local.amphoe,
      province: online.province || "ปัตตานี",
      road: online.road || "",
      source: online.source || "nominatim",
      confidence: online.tambon ? online.confidence || "medium" : tambonFromLocal ? "low" : online.confidence || "low",
    };
  };

  if (Date.now() >= googleDownUntil) {
    const fromGoogle = await queryGoogleGeocode(lon, lat);
    if (fromGoogle) return merge(fromGoogle);
  }

  const fromLongdo = await resolveLongdoArea(lon, lat);
  if (fromLongdo) return merge(fromLongdo);

  const fromNominatim = await queryNominatim(lon, lat);
  return fromNominatim ? merge(fromNominatim) : null;
}

/**
 * Area name for a coordinate. Never throws and never waits longer than one or two network timeouts: if no online
 * source answers, the local answer (confidence "low") is returned.
 */
export async function resolveArea(lon: number, lat: number, options: ResolveAreaOptions = {}): Promise<AreaInfo> {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    return { village: "", tambon: "", amphoe: "", province: "ปัตตานี", road: "", source: "district", confidence: "low" };
  }

  const key = cacheKey(lon, lat);
  const now = Date.now();

  const hit = memory.get(key);
  if (hit && now - hit.at < hit.ttl) return hit.info;

  // Only the area name is needed: reuse a nearby online answer within 35 m unless local boundary differs.
  if (!options.needRoad) {
    const localHint = await localArea(lon, lat);
    const near = recent.find((item) => {
      if (metersBetween(lon, lat, item.lon, item.lat) > NEARBY_REUSE_METERS) return false;
      if (localHint.amphoe && item.info.amphoe && localHint.amphoe !== item.info.amphoe) return false;
      if (localHint.tambon && item.info.tambon && localHint.tambon !== item.info.tambon) return false;
      return true;
    });
    if (near) return { ...near.info, road: "" };
  }

  const pending = inflight.get(key);
  if (pending) return pending;

  const task = (async () => {
    const online = await resolveOnline(lon, lat);
    if (online) {
      rememberArea(key, online, CACHE_TTL_MS);
      recent.unshift({ lon, lat, info: online });
      if (recent.length > 12) recent.pop();
      return online;
    }
    // Offline or rate limited: answer locally, but remember it only briefly so a later call can upgrade it.
    const fallback = await localArea(lon, lat);
    rememberArea(key, fallback, LOCAL_ANSWER_TTL_MS);
    return fallback;
  })().finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, task);
  return task;
}
