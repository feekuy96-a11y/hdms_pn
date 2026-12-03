// Candidate for the protected Sites Worker only. No worker route/manifest is registered.
// Keep intentionally unwired until platform header handling + dedicated broker are verified.
const writes = new Set(["createDraft", "updateDraftShared", "saveDraftDirection"]);
const reads = new Set(["readDraft", "listDrafts"]);
const draftIdShape = /^D2-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const reply = (status, payload) => Response.json(payload, { status, headers: {
  "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
} });
const deny = (status, code) => reply(status, { error: code });

export function normalizeScope(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  if (!writes.has(data.action) && !reads.has(data.action)) return null;
  if (data.action === "createDraft" || data.action === "listDrafts") {
    if (Object.hasOwn(data, "detourId")) return null;
    return { action: data.action, resource: "-", direction: "-" };
  }
  if (typeof data.detourId !== "string" || !draftIdShape.test(data.detourId) ||
      data.detourId.trim() !== data.detourId) return null;
  if (data.action === "saveDraftDirection" && data.direction !== "ab" && data.direction !== "ba") return null;
  return { action: data.action, resource: data.detourId, direction: data.action === "saveDraftDirection" ? data.direction : "-" };
}

async function checkedScope(request) {
  // Bounded streaming before decoding; do not rely on an attacker-controlled Content-Length.
  if (!request.body) return null;
  const reader = request.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 6 * 1024 * 1024) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let position = 0;
    for (const chunk of chunks) { bytes.set(chunk, position); position += chunk.byteLength; }
    return normalizeScope(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  } catch {
    return null;
  } finally { reader.releaseLock(); }
}

export async function handleOwnerBoundary(request, env) {
  if (env?.HDMS_OWNER_SITES_PLATFORM_VERIFIED !== "1" || !env.HDMS_OWNER_SITE_USER_ID ||
      typeof env.HDMS_OWNER_SITE_ORIGIN !== "string") return deny(503, "owner_access_unavailable");
  const url = new URL(request.url);
  if (url.origin !== env.HDMS_OWNER_SITE_ORIGIN || !url.origin.startsWith("https://") || url.search) return deny(403, "request_denied");
  if (url.pathname !== "/api/owner/split-session" && url.pathname !== "/api/owner/split-drafts") return deny(404, "not_found");

  // This header is authorized only at the official published dispatch ingress, never as a client claim.
  // A direct worker route that forwards arbitrary headers is incompatible with this entry point.
  const subject = request.headers.get("oai-authenticated-user-id");
  if (request.headers.has("OAI-Sites-Authorization") || request.headers.has("x-hdms-staff-code") || !subject) return deny(401, "owner_sign_in_required");
  if (subject !== env.HDMS_OWNER_SITE_USER_ID) return deny(403, "request_denied");

  if (url.pathname === "/api/owner/split-session") {
    if (request.method !== "GET") return deny(405, "method_not_allowed");
    return reply(200, { authenticated: true, canWrite: false });
  }

  if (request.method !== "POST") return deny(405, "method_not_allowed");
  if (request.headers.get("Origin") !== env.HDMS_OWNER_SITE_ORIGIN || request.headers.get("Sec-Fetch-Site") !== "same-origin" ||
      request.headers.get("x-hdms-owner-request") !== "1" ||
      request.headers.get("Content-Type")?.split(";",1)[0].trim().toLowerCase() !== "application/json") return deny(403, "request_denied");
  if (!await checkedScope(request)) return deny(400, "invalid_request");

  // No transport, key, writer, permission change or workspace mutation here. No flag bypasses this.
  return deny(503, "owner_broker_paused");
}

export default { fetch: handleOwnerBoundary };
