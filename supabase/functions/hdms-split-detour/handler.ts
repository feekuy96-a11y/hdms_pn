import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { accessCodeMatches, BODY_LIMIT, parseInput, validAccessCode, type Direction, type SavedDirection } from "./contract.ts";

const bucket = "hdms-split-detour-private";
const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
function reply(body: unknown, status = 200) { return Response.json(body, { status, headers }); }
const failed = (error: string, status: number) => reply({ error }, status);

async function readJson(req: Request) {
  const stream = req.body?.getReader();
  if (!stream) throw new Error("invalid");
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await stream.read();
      if (done) break;
      size += value.length;
      if (size > BODY_LIMIT) { await stream.cancel(); throw new Error("too_large"); }
      parts.push(value);
    }
  } finally { stream.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

type Details = Partial<Record<Direction, SavedDirection>>;
type SplitRow = { revision: number; details: Details; generation: string; directionMode: string; previous?: SavedDirection; error?: string };
export async function handle(req: Request) {
  if (req.method !== "POST") return failed("method_not_allowed", 405);
  const base = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const accessCode = Deno.env.get("HDMS_SPLIT_DETOUR_ACCESS_CODE");
  if (!base || !service || !validAccessCode(accessCode)) return failed("unavailable", 503);

  try {
    if (!await accessCodeMatches(req.headers.get("x-hdms-staff-code"), accessCode)) return failed("unauthorized", 401);
    const opts = { auth: { persistSession: false, autoRefreshToken: false } };
    let input: ReturnType<typeof parseInput>;
    try { input = parseInput(await readJson(req)); }
    catch (e) { return e instanceof Error && e.message === "too_large" ? failed("too_large", 413) : failed("invalid", 400); }
    const db = createClient(base, service, opts);
    const photos = db.storage.from(bucket);
    const rpcArgs = { p_detour_id: input.detourId };
    const { data: found, error: loadError } = await db.rpc("doh_staff_split_detour_details", rpcArgs);
    if (loadError || !found) return failed("unavailable", 503);
    function rejected(error: string) {
      const status = error === "forbidden" ? 403 : error === "not_found" ? 404 : error === "invalid" ? 400 : 409;
      return failed(error, status);
    }
    async function remove(paths: string[]) {
      if (!paths.length) return;
      try {
        const { error } = await photos.remove(paths);
        if (error) console.error("Split detour media removal failed");
      } catch { console.error("Split detour media removal failed"); }
    }
    async function present(row: SplitRow) {
      const prefix = input.detourId + "/";
      const out = await Promise.all(Object.entries(row.details).map(async ([direction, saved]) => {
        const endpoints = await Promise.all(([["start",saved.start],["end",saved.end]] as const).map(async ([slot, { photoPath, ...endpoint }]) => {
          if (!photoPath) return [slot, endpoint];
          if (!photoPath.startsWith(prefix) || !photoPath.endsWith("/" + direction + "/" + slot))
            throw new Error("Unexpected private media path");
          const { data, error } = await photos.createSignedUrl(photoPath, 300);
          if (error || !data?.signedUrl) throw new Error("Unable to sign private media");
          return [slot, { ...endpoint, url: data.signedUrl }];
        }));
        return [direction, { line: saved.line, roadSide: saved.roadSide, routeNote: saved.routeNote, guidance: saved.guidance, ...Object.fromEntries(endpoints) }];
      }));
      return reply({ revision: row.revision, details: Object.fromEntries(out) });
    }
    const current = found as SplitRow;
    if (current.error) return rejected(current.error);
    if (input.action === "read") return await present(current);
    if (input.expectedRevision !== current.revision) return rejected("conflict");
    const direction = input.direction;
    if ((direction === "ab" && current.directionMode === "REVERSE_ONLY") ||
        (direction === "ba" && current.directionMode === "FORWARD_ONLY")) return rejected("direction_not_allowed");
    const { start, end, ...notes } = input.details;
    const previous = current.details[direction];
    if ((start.keepPhoto && !previous?.start.photoPath) || (end.keepPhoto && !previous?.end.photoPath))
      return rejected("invalid");
    const paths: string[] = [];
    const operationId = crypto.randomUUID();
    async function materialize(slot: "start" | "end", endpoint: typeof start) {
      const { photo, keepPhoto, ...fields } = endpoint;
      if (!photo) return { ...fields, photoPath: keepPhoto ? previous?.[slot].photoPath : undefined };
      const photoPath = [input.detourId, operationId, direction, slot].join("/");
      paths.push(photoPath);
      const { error } = await photos.upload(photoPath, photo.bytes, { contentType: photo.mimeType, upsert: false });
      if (error) throw error;
      return { ...fields, photoPath };
    }
    let next: SavedDirection;
    try {
      next = { ...notes, start: await materialize("start", start), end: await materialize("end", end) };
    } catch {
      await remove(paths); // No database save has yet been attempted.
      return failed("photo_upload_failed", 502);
    }
    const { data, error } = await db.rpc("doh_staff_split_detour_details", {
      ...rpcArgs, p_direction: direction, p_expected: input.expectedRevision,
      p_details: next, p_generation: current.generation,
    });
    // An ambiguous transport/storage response can hide a committed revision. Never
    // delete an object that may now be referenced. Staff must reopen first.
    if (error || !data) return failed("save_status_unknown_reopen", 503);
    const committed = data as SplitRow;
    if (committed.error) { await remove(paths); return rejected(committed.error); }
    const unused = (["start","end"] as const).flatMap((slot) => {
      const old = committed.previous?.[slot].photoPath;
      return old && old.startsWith(input.detourId + "/") && old.endsWith("/" + direction + "/" + slot) &&
        old !== next[slot].photoPath ? [old] : [];
    });
    await remove(unused);
    // A signing failure after commit returns a reopen-specific error, not a false save failure.
    try { return await present(committed); } catch { return failed("saved_reopen", 503); }
  } catch { return failed("unavailable", 503); }
}
