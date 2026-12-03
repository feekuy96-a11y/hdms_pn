import type { Decision } from "../_shared/verified-owner.mts";
import { draftFingerprint, parseDraftInput, type Save, type Shared } from "./contract.ts";
import { BODY_LIMIT, matchesDirectionUrl, type SavedDirection } from "./route-fields.ts";

const retain = <T>(change: T | null | undefined, previous: T | undefined): T | undefined =>
  change === undefined ? previous : change === null ? undefined : change;

export const BUCKET = "hdms-split-detour-drafts-private";
export type Backend = {
  rpc(args: Record<string,unknown>): Promise<unknown>;
  photos: {
    upload(path: string, bytes: Uint8Array, mimeType: string): Promise<void>;
    sign(path: string, seconds: number): Promise<string>;
    remove(paths: string[]): Promise<void>;
  };
};

const headers = { "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff" };
function reply(body: unknown, status = 200) { return Response.json(body,{status,headers}); }
const errors: Record<string,number> = {
  method_not_allowed:405, unauthorized:401, not_found:404, invalid:400, too_large:413,
  unavailable:503, saved_reopen:503, save_status_unknown_reopen:503, photo_upload_failed:502,
  conflict:409, direction_exists:409, direction_not_allowed:409, event_not_found:409,
  operation_reused:409, duplicate_road_side:409,
};
function failed(error: string) { return Object.hasOwn(errors,error) ? reply({error},errors[error]) : reply({error:"unavailable"},503); }
function isCode(code: unknown): code is string { return typeof code === "string" && /^[A-Za-z0-9_-]{43}$/.test(code) && code.length === 43; }
async function codeMatches(provided: unknown, expected: string) {
  if (!isCode(provided)) return false;
  const hash = async (s:string) => new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));
  const [a,b] = await Promise.all([hash(provided),hash(expected)]);
  let mismatch = 0;
  for (let i=0;i<a.length;i++) mismatch |= a[i]^b[i];
  return mismatch === 0;
}

async function readJson(req: Request) {
  const stream = req.body?.getReader();
  if (!stream) throw new Error("invalid");
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const {done,value} = await stream.read();
      if (done) break;
      size += value.length;
      if (size > BODY_LIMIT) { await stream.cancel().catch(() => {}); throw new Error("too_large"); }
      parts.push(value);
    }
  } finally { stream.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part,offset); offset += part.length; }
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
type Draft = { detourId:string; revision:number; shared:Shared & {status:"DRAFT"}; details:Partial<Record<"ab"|"ba",SavedDirection>> };
type Rpc = { error?:string; snapshot?:Draft; applied?:boolean; pending?:boolean; previous?:SavedDirection } & Partial<Draft>;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const draftIdPattern = new RegExp("^D2-" + UUID + "$");
function trustedPath(path:string,id:string,dir:string,slot:string) {
  return draftIdPattern.test(id) && (dir === "ab" || dir === "ba") && (slot === "start" || slot === "end") &&
    new RegExp("^" + id + "/" + UUID + "/" + dir + "/" + slot + "$").test(path) && !path.endsWith("\n");
}

type OwnerChannel = { enabled?: string; origin?: string; verify: (headers: Headers) => Promise<Decision> };
function canonicalHttpsOrigin(value: string | undefined) {
  try { const url = new URL(value ?? ""); return url.protocol === "https:" && url.origin === value ? value : undefined; }
  catch { return undefined; }
}

export function makeDraftHandler(machineCode: string | undefined, createBackend: () => Backend, owner?: OwnerChannel) {
  async function handleAuthorized(req: Request) {
    try {
      let input: ReturnType<typeof parseDraftInput>;
      try { input = parseDraftInput(await readJson(req)); }
      catch(e) { return failed(e instanceof Error && e.message === "too_large" ? "too_large" : "invalid"); }
      const backend = createBackend();
      const load = async (args: Record<string,unknown>) => {
        const payload = await backend.rpc(args);
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("upstream");
        return payload as Rpc;
      };
      async function remove(paths: string[]) {
        if (!paths.length) return;
        try { await backend.photos.remove(paths); }
        catch { console.error("Private split draft media cleanup failed"); }
      }
      async function present(row: Draft) {
        if (!draftIdPattern.test(row.detourId) || row.shared.status !== "DRAFT") throw new Error("unexpected_draft");
        const directions = await Promise.all(Object.entries(row.details).map(async ([dir,detail]) => {
          if (dir !== "ab" && dir !== "ba") throw new Error("unexpected_direction");
          const endpoints = await Promise.all((["start","end"] as const).map(async slot => {
            const {photoPath,coord,caption,photoCoord,area} = detail[slot];
            if (!photoPath) return [slot,{coord,caption,photoCoord,area}];
            if (!trustedPath(photoPath,row.detourId,dir,slot)) throw new Error("unexpected_media_path");
            const url = await backend.photos.sign(photoPath,300);
            const parsed = new URL(url);
            if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("unexpected_signed_url");
            return [slot,{coord,caption,photoCoord,area,url}];
          }));
          return [dir,{line:detail.line,roadSide:detail.roadSide,routeNote:detail.routeNote,guidance:detail.guidance,
            durationMinutes:detail.durationMinutes,surfaceCondition:detail.surfaceCondition,googleMapsUrl:detail.googleMapsUrl,...Object.fromEntries(endpoints)}];
        }));
        return reply({detourId:row.detourId,revision:row.revision,shared:row.shared,details:Object.fromEntries(directions)});
      }
      async function presentCommitted(row: Draft) {
        try { return await present(row); } catch { return failed("saved_reopen"); }
      }
      if (input.action === "listDrafts") {
        const result = await load({p_action:input.action,p_id:input.cursor,p_limit:input.limit});
        if (result.error) return failed(result.error);
        return reply(result);
      }
      if (input.action === "readDraft") {
        const result = await load({p_action:input.action,p_id:input.detourId});
        return result.error ? failed(result.error) : await present(result as Draft);
      }

      const writeArgs = {p_operation:input.operationId,p_fingerprint:await draftFingerprint(input),
        p_id:"detourId" in input ? input.detourId : undefined,p_expected:"expectedRevision" in input ? input.expectedRevision : undefined};
      if (input.action === "createDraft" || input.action === "updateDraftShared") {
        let result: Rpc;
        try { result = await load({...writeArgs,p_action:input.action,p_payload:input.shared}); }
        catch { return failed("save_status_unknown_reopen"); }
        if (result.error) return failed(result.error);
        return result.snapshot ? await presentCommitted(result.snapshot) : failed("save_status_unknown_reopen");
      }

      const probe = await load({...writeArgs,p_action:"probe"});
      if (probe.error) return failed(probe.error);
      if (probe.snapshot) return await presentCommitted(probe.snapshot);
      if (!probe.pending) return failed("unavailable");
      const current = await load({p_action:"readDraft",p_id:input.detourId});
      if (current.error) return failed(current.error);
      if (current.revision !== input.expectedRevision) {
        // An identical operation may have appeared between the probe and read.
        const retry = await load({...writeArgs,p_action:"probe"});
        if (retry.error) return failed(retry.error);
        return retry.snapshot ? await presentCommitted(retry.snapshot) : failed("conflict");
      }
      const {detourId,direction} = input;
      const mode = current.shared?.mode;
      if (direction === "ab" && mode === "REVERSE_ONLY" || direction === "ba" && mode === "FORWARD_ONLY") return failed("direction_not_allowed");
      const {start,end,durationMinutes,surfaceCondition,googleMapsUrl,...fields} = input.details;
      const previous = current.details?.[direction];
      // Omitted metadata is preserved for older clients; an explicit null clears it.
      const navigation = retain(googleMapsUrl,previous?.googleMapsUrl);
      if (navigation && !matchesDirectionUrl(navigation,start.coord,end.coord)) return failed("invalid");
      if (current.details?.[direction === "ab" ? "ba" : "ab"]?.roadSide === fields.roadSide) return failed("duplicate_road_side");
      if (start.keepPhoto && !previous?.start.photoPath || end.keepPhoto && !previous?.end.photoPath) return failed("invalid");

      const staged: string[] = [];
      const attempt = crypto.randomUUID();
      async function materialize(slot:"start"|"end", endpoint:Save["details"]["start"]) {
        const {photo,keepPhoto,photoCoord,area,...base} = endpoint;
        const rest = {...base,photoCoord:retain(photoCoord,previous?.[slot].photoCoord),area:retain(area,previous?.[slot].area)};
        if (keepPhoto) {
          const path = previous?.[slot].photoPath;
          if (!path || !trustedPath(path,detourId,direction,slot)) throw new Error("unexpected_media_path");
          return {...rest,photoPath:path};
        }
        if (!photo) return rest;
        const photoPath = [detourId,attempt,direction,slot].join("/");
        staged.push(photoPath);
        await backend.photos.upload(photoPath,photo.bytes,photo.mimeType);
        return {...rest,photoPath};
      }
      let next: SavedDirection;
      try { next = {...fields,durationMinutes:retain(durationMinutes,previous?.durationMinutes),
        surfaceCondition:retain(surfaceCondition,previous?.surfaceCondition),googleMapsUrl:navigation,start:await materialize("start",start),end:await materialize("end",end)}; }
      catch { await remove(staged); return failed("photo_upload_failed"); }
      let result: Rpc;
      try { result = await load({...writeArgs,p_action:input.action,p_direction:direction,p_payload:next}); }
      catch { return failed("save_status_unknown_reopen"); } // Never delete possibly committed candidates.
      if (result.error || result.applied === false) await remove(staged);
      if (result.error) return failed(result.error);
      if (!result.snapshot) return failed("save_status_unknown_reopen");
      // Old photos are intentionally left for independently reviewed reconciliation.
      // A still-live signed URL and reader snapshot may legitimately reference them.
      return await presentCommitted(result.snapshot);
    } catch { return failed("unavailable"); }
  }

  const ownerOrigin = canonicalHttpsOrigin(owner?.origin);
  return async (req: Request) => {
    if (owner?.enabled === "1") {
      // Origin is a browser transport constraint, never authorization.
      if (!ownerOrigin || req.headers.get("origin") !== ownerOrigin) return failed("unauthorized");
      const cors = {
        "Access-Control-Allow-Origin": ownerOrigin,
        "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "authorization, apikey, content-type",
        "Vary": "Origin",
      };
      if (req.method === "OPTIONS") {
        if (req.headers.get("Access-Control-Request-Method") !== "POST") return failed("method_not_allowed");
        return new Response(null, { status: 204, headers: { ...headers, ...cors } });
      }
      let response: Response;
      if (req.method !== "POST") response = failed("method_not_allowed");
      else {
        let verified = false;
        try { verified = !req.headers.has("x-hdms-staff-code") && (await owner.verify(req.headers)).ok; }
        catch { /* deny */ }
        response = verified ? await handleAuthorized(req) : failed("unauthorized");
      }
      for (const [key, value] of Object.entries(cors)) response.headers.set(key, value);
      return response;
    }

    // Existing local-only broker protocol; no browser session fallback.
    if (req.method !== "POST") return failed("method_not_allowed");
    if (req.headers.has("origin") || req.headers.has("authorization")) return failed("unauthorized");
    if (!isCode(machineCode)) return failed("unavailable");
    if (!await codeMatches(req.headers.get("x-hdms-staff-code"), machineCode).catch(() => false)) return failed("unauthorized");
    return handleAuthorized(req);
  };
}
