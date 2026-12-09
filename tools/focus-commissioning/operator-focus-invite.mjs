import { privateFocusCheckpoint } from "../../supabase/functions/_shared/private-focus-checkpoint.mjs";

// This adapter is not mounted. The store must verify the hash, scope, expiry and
// revocation inside the *same* transaction as the checkpoint read or save.
export function createOperatorFocusInviteHandler({ enabled, origin, store }) {
  const validOrigin = (() => {
    try { return new URL(origin).protocol === "https:" && new URL(origin).origin === origin; }
    catch { return false; }
  })();
  return async request => {
    const allowed = validOrigin && request.headers.get("origin") === origin;
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      Vary: "Origin, Authorization", ...(allowed ? { "Access-Control-Allow-Origin": origin } : {}) };
    const reply = (status, code) => Response.json(status, { status: code, headers });
    if (enabled !== true || typeof store?.transaction !== "function") return reply({ status: "unavailable" }, 503);
    if (!allowed) return reply({ status: "denied" }, 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...headers,
      "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "authorization, content-type" } });
    if (request.method !== "POST") return reply({ status: "denied" }, 405);
    if (new URL(request.url).search || request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json")
      return reply({ status: "invalid" }, 415);

    // Distinct credential format: never accept a photo invite or a Supabase JWT.
    const token = /^Bearer (hfo1_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048])$/.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!token) return reply({ status: "denied" }, 403);
    const body = await boundedBody(request).catch(() => null);
    const scope = body?.action === "SAVE" ? body.command?.scope : body?.scope;
    const change = body?.command?.change;
    const preview = body?.action === "PREVIEW" && Object.hasOwn(body, "scope");
    const save = body?.action === "SAVE" && body.command && Object.keys(body.command).length === 2 && change;
    if (!body || Object.keys(body).length !== 2 || (!preview && !save) ||
        !scope || Object.keys(scope).length !== 2 || !Object.hasOwn(scope, "routeId") || !Object.hasOwn(scope, "direction"))
      return reply({ status: "invalid" }, 422);
    try {
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
      const inviteHash = Array.from(digest, n => n.toString(16).padStart(2, "0")).join("");
      const result = await privateFocusCheckpoint({ owner: { inviteHash }, scope, change: save ? change : undefined, store });
      return reply(result.status === "ready" ? { ...result, scope } : result, ({ ready: 200, saved: 200, conflict: 409, denied: 403, invalid: 422 })[result.status] ?? 503);
    } catch { return reply({ status: "unavailable" }, 503); }
  };
}

async function boundedBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(8192);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) { await reader.cancel(); return null; }
      bytes.set(value, size);
      size += value.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
  } finally { reader.releaseLock(); }
}
