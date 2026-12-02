import { matchApprovedNavigationAnchors } from "../_shared/google-maps-ordered-anchors.ts";

export const PHOTO_LIMIT = 2 * 1024 * 1024;
export const BODY_LIMIT = 6 * 1024 * 1024;
export type Direction = "ab" | "ba";
export type RoadSide = "left" | "right";
type Coord = [number, number];
type Media = { mimeType: string; bytes: Uint8Array };
type Area = { subdistrict?: string; district?: string; province?: string };
type EndpointExtras = { photoCoord: Coord; area: Area };
type DirectionExtras = { durationMinutes: number; surfaceCondition: string; googleMapsUrl: string };
type Updates<T> = { [K in keyof T]?: T[K] | null };
type Endpoint = { coord: Coord; caption?: string; keepPhoto?: true; photo?: Media } & Updates<EndpointExtras>;
export type SavedEndpoint = { coord: Coord; caption?: string; photoPath?: string } & Partial<EndpointExtras>;
export type SavedDirection = { start: SavedEndpoint; end: SavedEndpoint; roadSide?: RoadSide; line: Coord[]; routeNote?: string; guidance?: string } & Partial<DirectionExtras>;
export type SaveDirection = Omit<SavedDirection, "start" | "end" | "roadSide" | keyof DirectionExtras> & Updates<DirectionExtras> & { start: Endpoint; end: Endpoint; roadSide: RoadSide };
function invalid(): never { throw new Error("invalid"); }
function record(value: unknown, allowed: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const item = value as Record<string, unknown>;
  if (Object.keys(item).some((key) => !allowed.includes(key))) invalid();
  return item;
}
function coord(value: unknown): Coord {
  if (!Array.isArray(value) || value.length !== 2 ||
      value.some((part) => typeof part !== "number" || !Number.isFinite(part)) ||
      Math.abs(value[0]) > 180 || Math.abs(value[1]) > 90) invalid();
  return [value[0], value[1]];
}
function optionalText(value: unknown, max: number) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > max || value.includes("\u0000")) invalid();
  return value.trim() || undefined;
}
function area(value: unknown): Area {
  const a = record(value, ["subdistrict","district","province"]);
  const normalized = { subdistrict: optionalText(a.subdistrict, 120), district: optionalText(a.district, 120), province: optionalText(a.province, 120) };
  if (!Object.values(normalized).some(Boolean)) invalid();
  return normalized;
}

function duration(value: unknown) {
  if (value === undefined || value === null) return value;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 1440) invalid();
  return value;
}

function optionalUpdateText(value: unknown, max: number) {
  return value === null ? null : optionalText(value, max);
}

export function matchesDirectionUrl(value: string, start: Coord, end: Coord) {
  return matchApprovedNavigationAnchors(value, [start[1],start[0]], [end[1],end[0]]) !== null;
}

const equal = (a: Coord, b: Coord) => a[0] === b[0] && a[1] === b[1];

function photo(value: unknown): Media {
  const { mimeType, dataBase64 } = record(value, ["mimeType","dataBase64"]);
  if (typeof dataBase64 !== "string" || dataBase64.length > Math.ceil(PHOTO_LIMIT / 3) * 4 ||
      typeof mimeType !== "string") invalid();
  const bytes = Uint8Array.from(atob(dataBase64), (x) => x.charCodeAt(0));
  if (bytes.length > PHOTO_LIMIT) invalid();
  const signature = (sequence: number[], offset = 0) => sequence.every((n,i) => bytes[offset+i] === n);
  const png = mimeType === "image/png" && bytes.length >= 24 &&
    signature([137,80,78,71,13,10,26,10]) && signature([73,72,68,82], 12);
  const jpeg = mimeType === "image/jpeg" && bytes.length >= 8 &&
    signature([255,216,255]) && signature([255,217], bytes.length-2);
  const webp = mimeType === "image/webp" && bytes.length >= 20 &&
    signature([82,73,70,70]) && signature([87,69,66,80], 8) && signature([86,80,56], 12);
  if (!png && !jpeg && !webp) invalid();
  return { mimeType, bytes };
}
function endpoint(value: unknown): Endpoint {
  const input = record(value, ["coord","caption","keepPhoto","newPhoto","photoCoord","area"]);
  if (input.keepPhoto !== undefined && input.keepPhoto !== true) invalid();
  if (input.keepPhoto === true && input.newPhoto !== undefined) invalid();
  return { coord: coord(input.coord), caption: optionalText(input.caption, 500), keepPhoto: input.keepPhoto,
    photo: input.newPhoto === undefined ? undefined : photo(input.newPhoto),
    photoCoord: input.photoCoord == null ? input.photoCoord : coord(input.photoCoord),
    area: input.area == null ? input.area : area(input.area) };
}
export function parseDirectionDetails(value: unknown): SaveDirection {
  const d = record(value, ["start","end","roadSide","line","routeNote","guidance","durationMinutes","surfaceCondition","googleMapsUrl"]);
  if (d.roadSide !== "left" && d.roadSide !== "right") invalid();
  const start = endpoint(d.start), end = endpoint(d.end);
  if (!Array.isArray(d.line) || d.line.length < 2 || d.line.length > 4000) invalid();
  const line = d.line.map(coord);
  if (equal(start.coord, end.coord) || !equal(start.coord, line[0]) || !equal(end.coord, line[line.length - 1])) invalid();
  const googleMapsUrl = optionalUpdateText(d.googleMapsUrl, 4096);
  if (googleMapsUrl && !matchesDirectionUrl(googleMapsUrl,start.coord,end.coord)) invalid();
  return { start, end, line, roadSide: d.roadSide,
    routeNote: optionalText(d.routeNote, 2000), guidance: optionalText(d.guidance, 12000),
    durationMinutes: duration(d.durationMinutes), surfaceCondition: optionalUpdateText(d.surfaceCondition, 500), googleMapsUrl };
}
