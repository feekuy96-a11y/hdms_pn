const KEY = process.env.NEXT_PUBLIC_HDMS_LONGDO_PLACES_KEY?.trim();
export const LONGDO_PLACES_AVAILABLE = Boolean(KEY);

type Dict = Record<string, unknown>;
const row = (v: unknown): Dict => v && typeof v === "object" && !Array.isArray(v) ? v as Dict : {};
const text = (v: unknown) => typeof v === "string" ? v.trim().slice(0, 220) : "";
const coord = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : NaN;
function inThailand(lon: number, lat: number) {
  return lon >= 97 && lon <= 106 && lat >= 5 && lat <= 22;
}
export function parseLongdoPlaces(input: unknown) {
  const entries = row(input).data;
  if (!Array.isArray(entries)) return [];
  const ids = new Set<string>();
  return entries.slice(0, 30).flatMap(raw => {
    const v = row(raw);
    const lon = coord(v.lon), lat = coord(v.lat), name = text(v.name), id = text(v.id);
    if (!name || !id || ids.has(id) || !inThailand(lon, lat)) return [];
    ids.add(id);
    const address = text(v.address);
    return [{ id:"longdo-"+id, name, displayName:address || "Longdo Map", province:"",
      center:[lon,lat] as [number,number], type:text(v.type)||"place", source:"longdo" as const }];
  }).slice(0, 8);
}

export type LongdoArea = { province:string; district:string; subdistrict:string };
export function parseLongdoArea(input: unknown): LongdoArea | null {
  const v = row(input), province = text(v.province);
  if (!province || (typeof v.country === "string" && !/^(TH|THA|Thailand|ประเทศไทย|ไทย)$/i.test(v.country.trim()))) return null;
  return { province, district:text(v.district), subdistrict:text(v.subdistrict) };
}

const PLACE_SEARCH_TIMEOUT_MS = 22_000;
const REVERSE_LOOKUP_TIMEOUT_MS = 12_000;

function request(endpoint:string, params:Record<string,string>, timeoutMs:number, signal?:AbortSignal) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({...params,key:KEY??"",locale:"th"}).toString();
  const deadline = AbortSignal.timeout(timeoutMs);
  return fetch(url, { credentials:"omit", referrerPolicy:"strict-origin-when-cross-origin",
    signal:signal ? AbortSignal.any([signal,deadline]) : deadline });
}

export async function searchLongdoPlaces(query:string, signal?:AbortSignal) {
  if (!KEY || query.length < 3) return [];
  const res = await request("https://search.longdo.com/mapsearch/json/search",
    { keyword:query.slice(0,160), lon:"101.25", lat:"6.86", limit:"8" }, PLACE_SEARCH_TIMEOUT_MS, signal);
  if (!res.ok) throw new Error("place lookup unavailable");
  return parseLongdoPlaces(await res.json());
}

export async function lookupLongdoArea([lon,lat]:[number,number], signal:AbortSignal) {
  if (!KEY || !inThailand(lon,lat)) return null;
  const res = await request("https://api.longdo.com/map/services/address",
    { lon:lon.toFixed(6), lat:lat.toFixed(6), noelevation:"1", noroad:"1" }, REVERSE_LOOKUP_TIMEOUT_MS, signal);
  if (!res.ok) throw new Error("area lookup unavailable");
  return parseLongdoArea(await res.json());
}
