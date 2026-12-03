import { normalizeScope } from "./worker.mjs";

const SESSION = "/api/owner/split-session";
const DRAFTS = "/api/owner/split-drafts";
const MEDIA = "/api/owner/split-media/";
const tokenPattern = /^[A-Za-z0-9_-]{32,64}$/u;
const mimeTypes = new Set(["image/jpeg","image/png","image/webp"]);
const headers = {
  "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};
const reply = (status, body) => Response.json(body, {status, headers});
const deny = (status, error="request_denied") => reply(status, {error});
const choices = (data, keys) => Object.fromEntries(keys.filter(key => data?.[key] !== undefined).map(key => [key,data[key]]));

async function readRequest(request) {
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const decoder = new TextDecoder("utf-8", {fatal:true,ignoreBOM:true});
  let size = 0, text = "";
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 6 * 1024 * 1024) { await reader.cancel(); return undefined; }
      text += decoder.decode(value,{stream:true});
    }
    return text + decoder.decode();
  } catch { return undefined; }
  finally { reader.releaseLock(); }
}

function summary(data) {
  if (!normalizeScope({action:"readDraft",detourId:data?.detourId}) || !Number.isInteger(data.revision) ||
      data.revision < 1 || data.shared?.status !== "DRAFT") throw new Error("private result invalid");
  return {detourId:data.detourId,revision:data.revision,shared:choices(data.shared,["name","eventId","mode","status"])};
}

const refOk = ref => typeof ref === "string" && tokenPattern.test(ref) && !ref.endsWith("\n");

/**
 * Unmounted. Inject the #269 verifier, a separately signed one-use receiver,
 * an authoritative media-binding store, and a server-only media reader.
 * The reader must re-check the exact current draft revision/direction/slot
 * and use private stored Storage metadata, never a caller/provider URL.
 */
export function createSplitHostGateway({origin, verifyOwnerSession, sendSigned, media, readPrivatePhoto, enabled=false}) {
  if (typeof origin !== "string" || !origin.startsWith("https://") || new URL(origin).origin !== origin)
    throw new Error("dedicated HTTPS origin required");
  const ready = enabled === true && [verifyOwnerSession, sendSigned, media?.issue, media?.read, readPrivatePhoto].every(fn => typeof fn === "function");
  return async function handle(request) {
    const url = new URL(request.url);
    if (url.origin !== origin || url.search || url.hash) return deny(403);
    const path = url.pathname;
    if (path !== SESSION && path !== DRAFTS && !path.startsWith(MEDIA)) return deny(404);
    let actor;
    try { actor = await verifyOwnerSession?.(request); } catch { return deny(503,"owner_verifier_unavailable"); }
    if (!actor?.subject || typeof actor.subject !== "string") return deny(401);
    if (path === SESSION) return request.method === "GET" ? reply(200,{authenticated:true,canWrite:ready}) : deny(405);
    if (!ready) return deny(503,"owner_broker_paused");
    try {
      if (path.startsWith(MEDIA)) {
        const ref=path.slice(MEDIA.length);
        if (request.method !== "GET" || request.headers.get("Sec-Fetch-Site") !== "same-origin" || !refOk(ref)) return deny(403);
        const binding=await media.read(ref);
        if (!binding || binding.subject !== actor.subject || binding.expires <= Date.now() ||
            !Number.isSafeInteger(binding.expires) || !Number.isSafeInteger(binding.revision) || binding.revision < 1 ||
            !normalizeScope({action:"readDraft",detourId:binding.detourId}) ||
            !["ab","ba"].includes(binding.direction) || !["start","end"].includes(binding.slot)) return deny(404);
        const result=await readPrivatePhoto(binding);
        if (!(result?.bytes instanceof Uint8Array) || result.bytes.length > 6 * 1024 * 1024 ||
            result.bytes.length === 0 || !mimeTypes.has(result.contentType)) return deny(404);
        return new Response(result.bytes,{status:200,headers:{...headers,"Content-Type":result.contentType}});
      }
      if (request.method !== "POST") return deny(405);
      if (request.headers.get("Origin") !== origin || request.headers.get("Sec-Fetch-Site") !== "same-origin" ||
          request.headers.get("x-hdms-owner-request") !== "1" ||
          request.headers.get("Content-Type")?.split(";",1)[0].trim().toLowerCase() !== "application/json") return deny(403);
      const raw = await readRequest(request);
      let scope;
      try { scope = normalizeScope(JSON.parse(raw ?? "")); } catch { return deny(400,"invalid_request"); }
      if (!scope) return deny(400,"invalid_request");
      // sendSigned must sign the exact raw UTF-8 bytes and enforce receiver
      // scope/replay before any existing private Edge or Storage interaction.
      const result = await sendSigned({subject:actor.subject,scope,raw});
      if ([400,404,409].includes(result?.status)) return deny(result.status,"draft_request_failed");
      if (result?.status !== 200) return deny(503,"private_writer_unavailable");
      if (scope.action === "listDrafts") {
        if (!Array.isArray(result.data?.items) || result.data.items.length > 50) throw new Error("invalid list");
        return reply(200,{items:result.data.items.map(summary),...choices(result.data,["cursor"])});
      }
      const record = summary(result.data);
      if (scope.resource !== "-" && scope.resource !== record.detourId) throw new Error("wrong draft result");
      const details = {};
      for (const direction of ["ab","ba"]) {
        const value = result.data.details?.[direction];
        if (!value) continue;
        const saved = choices(value,["line","roadSide","routeNote","guidance","durationMinutes","surfaceCondition","googleMapsUrl"]);
        for (const slot of ["start","end"]) {
          const endpoint=value[slot];
          if (!endpoint) throw new Error("invalid endpoint");
          saved[slot]=choices(endpoint,["coord","caption","photoCoord","area"]);
          if (typeof endpoint.url === "string" || endpoint.hasPhoto === true) {
            const ref=await media.issue({subject:actor.subject,detourId:record.detourId,revision:record.revision,
              direction,slot,expires:Date.now()+5*60*1000});
            if (!refOk(ref)) throw new Error("incorrect media ref");
            saved[slot].url=MEDIA+ref;
          }
        }
        details[direction]=saved;
      }
      return reply(200,{...record,details});
    } catch { return deny(503,"private_broker_unavailable"); }
  };
}
