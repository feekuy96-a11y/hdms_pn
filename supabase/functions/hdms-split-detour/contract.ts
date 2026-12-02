export const PHOTO_LIMIT = 2 * 1024 * 1024;
export const BODY_LIMIT = 6 * 1024 * 1024;
export type Direction = "ab" | "ba";
export type RoadSide = "left" | "right";
type Coord = [number, number];
type Media = { mimeType: string; bytes: Uint8Array };
type Endpoint = { coord: Coord; caption?: string; keepPhoto?: true; photo?: Media };
export type SavedEndpoint = { coord: Coord; caption?: string; photoPath?: string };
export type SavedDirection = { start: SavedEndpoint; end: SavedEndpoint; roadSide?: RoadSide; line: Coord[]; routeNote?: string; guidance?: string };
type SaveDirection = Omit<SavedDirection, "start" | "end" | "roadSide"> & { start: Endpoint; end: Endpoint; roadSide: RoadSide };
type Input = { action: "read"; detourId: string } |
  { action: "save"; detourId: string; direction: Direction; expectedRevision: number; details: SaveDirection };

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
  const input = record(value, ["coord","caption","keepPhoto","newPhoto"]);
  if (input.keepPhoto !== undefined && input.keepPhoto !== true) invalid();
  if (input.keepPhoto === true && input.newPhoto !== undefined) invalid();
  return { coord: coord(input.coord), caption: optionalText(input.caption, 500), keepPhoto: input.keepPhoto,
    photo: input.newPhoto === undefined ? undefined : photo(input.newPhoto) };
}
export function parseInput(value: unknown): Input {
  const o = record(value, ["action","detourId","direction","expectedRevision","details"]);
  if (typeof o.detourId !== "string" || !/^[A-Za-z0-9_-]{1,50}$/.test(o.detourId)) invalid();
  if (o.action === "read") {
    if (Object.keys(o).length !== 2) invalid();
    return { action: "read", detourId: o.detourId };
  }
  if (o.action !== "save" || (o.direction !== "ab" && o.direction !== "ba") ||
      typeof o.expectedRevision !== "number" || !Number.isSafeInteger(o.expectedRevision) ||
      o.expectedRevision < 0 || o.expectedRevision >= 2147483647) invalid();
  const d = record(o.details, ["start","end","roadSide","line","routeNote","guidance"]);
  if (d.roadSide !== "left" && d.roadSide !== "right") invalid();
  const start = endpoint(d.start), end = endpoint(d.end);
  if (!Array.isArray(d.line) || d.line.length < 2 || d.line.length > 4000) invalid();
  const line = d.line.map(coord);
  if (equal(start.coord, end.coord) || !equal(start.coord, line[0]) || !equal(end.coord, line[line.length-1])) invalid();
  return { action: "save", detourId: o.detourId, direction: o.direction,
    expectedRevision: o.expectedRevision, details: { start, end, line, roadSide: d.roadSide,
      routeNote: optionalText(d.routeNote, 2000), guidance: optionalText(d.guidance, 12000) } };
}

const accessCodePattern = /^[A-Za-z0-9_-]{43}$/;
export const validAccessCode = (code: string | null | undefined): code is string =>
  typeof code === "string" && accessCodePattern.test(code);

export async function accessCodeMatches(candidate: string | null, configured: string) {
  if (!validAccessCode(candidate) || !validAccessCode(configured)) return false;
  const hash = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [a,b] = await Promise.all([hash(candidate),hash(configured)]);
  let mismatch = 0;
  for (let i = 0; i < 32; i++) mismatch |= a[i] ^ b[i];
  return mismatch === 0;
}
