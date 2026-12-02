import { parseDirectionDetails, type Direction, type SaveDirection } from "./route-fields.ts";

export type Shared = { name: string; eventId?: string; mode: "TWO_WAY" | "FORWARD_ONLY" | "REVERSE_ONLY" };
export type Save = { detourId: string; direction: Direction; expectedRevision: number; details: SaveDirection };
type Mutation = { operationId: string };
export type Input = ({ action: "createDraft"; shared: Shared } & Mutation) |
  { action: "readDraft"; detourId: string } |
  { action: "listDrafts"; cursor?: string; limit: number } |
  ({ action: "updateDraftShared"; detourId: string; expectedRevision: number; shared: Shared } & Mutation) |
  ({ action: "saveDraftDirection" } & Mutation & Save);

const uuidBody = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const draftPattern = new RegExp("^D2-" + uuidBody + "$");
const operationPattern = new RegExp("^" + uuidBody + "$");

function reject(): never { throw new Error("invalid"); }
function record(input: unknown): Record<string,unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) reject();
  return input as Record<string,unknown>;
}
function keys(input: Record<string,unknown>, allow: string[]) {
  if (Object.keys(input).some(k => !allow.includes(k))) reject();
}
function string(input: unknown, re: RegExp): string {
  if (typeof input !== "string" || !re.test(input) || input.endsWith("\n")) reject();
  return input;
}
const control = /[\u0000-\u001f\u007f]/;
function clean(input: unknown, max: number) {
  if (typeof input !== "string" || input.length > max || !input.trim() || control.test(input)) reject();
  return input.trim();
}
function shared(obj: unknown): Shared {
  const p = record(obj);
  keys(p, ["name","eventId","mode"]);
  if (p.mode !== "TWO_WAY" && p.mode !== "FORWARD_ONLY" && p.mode !== "REVERSE_ONLY") reject();
  const name = clean(p.name,160);
  const eventId = p.eventId === undefined ? undefined : clean(p.eventId,128);
  return { name, eventId, mode: p.mode };
}
function boundedInt(n: unknown, min: number, max: number): number {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < min || n > max) reject();
  return n;
}

export function parseDraftInput(input: unknown): Input {
  const p = record(input);
  switch (p.action) {
    case "createDraft":
      keys(p,["action","operationId","shared"]);
      return { action:p.action, operationId:string(p.operationId,operationPattern), shared:shared(p.shared) };
    case "readDraft":
      keys(p,["action","detourId"]);
      return { action:p.action, detourId:string(p.detourId,draftPattern) };
    case "listDrafts":
      keys(p,["action","cursor","limit"]);
      return { action:p.action, cursor:p.cursor === undefined ? undefined : string(p.cursor,draftPattern),
        limit:p.limit === undefined ? 25 : boundedInt(p.limit,1,50) };
    case "updateDraftShared":
      keys(p,["action","detourId","expectedRevision","operationId","shared"]);
      return { action:p.action, detourId:string(p.detourId,draftPattern), operationId:string(p.operationId,operationPattern),
        expectedRevision:boundedInt(p.expectedRevision,1,2147483646), shared:shared(p.shared) };
    case "saveDraftDirection": {
      keys(p,["action","detourId","expectedRevision","operationId","direction","details"]);
      const detourId = string(p.detourId,draftPattern);
      if (p.direction !== "ab" && p.direction !== "ba") reject();
      return { action:p.action, detourId, direction:p.direction,
        expectedRevision:boundedInt(p.expectedRevision,1,2147483646),
        operationId:string(p.operationId,operationPattern), details:parseDirectionDetails(p.details) };
    }
    default: return reject();
  }
}

async function digest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  return Array.from(hash,x => x.toString(16).padStart(2,"0")).join("");
}
export async function draftFingerprint(input: Extract<Input,Mutation>) {
  if (input.action !== "saveDraftDirection") return digest(new TextEncoder().encode(JSON.stringify(input)));
  async function endpoint(slot: Save["details"]["start"]) {
    const { photo, ...rest } = slot;
    return { ...rest, photo: photo ? { mimeType:photo.mimeType, sha256:await digest(Uint8Array.from(photo.bytes)) } : undefined };
  }
  return digest(new TextEncoder().encode(JSON.stringify({ ...input, details:{ ...input.details,
    start:await endpoint(input.details.start), end:await endpoint(input.details.end) } })));
}
