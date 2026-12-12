// Option B: no new login, no browser API key for Longdo, no detached Ed25519 key.
import { pilot } from "./pn2065-signed-preview.mjs";
import { createApprovedDetourLongdoCaller } from "./approved-detour-longdo-caller.mjs";
import { createPn2065ApprovalConsumer } from "./pn2065-longdo-approval-consumer.mjs";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const tokenPattern = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

export function createPn2065SessionPreview({ enabled, entitlementConfirmed, displayApproved, siteOrigin,
  ownerId, operationId, verifySession, rpc, getServerCredential, fetchProvider = fetch }) {
  const ready = enabled === true && entitlementConfirmed === true && displayApproved === true &&
    siteOrigin === "https://feekuy96-a11y.github.io" && uuid.test(ownerId ?? "") && uuid.test(operationId ?? "") &&
    typeof verifySession === "function" && typeof rpc === "function" && typeof getServerCredential === "function";
  return async request => {
    // Origin is delivery protection, not the identity or authorization control.
    const origin = request.headers.get("Origin");
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", Vary: "Origin" };
    if (origin === siteOrigin && ready) Object.assign(headers, {
      "Access-Control-Allow-Origin": siteOrigin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "authorization, content-type, apikey",
    });
    const answer = (status, body) => Response.json(body, { status, headers });
    if (!ready || origin !== siteOrigin) return answer(403, { error:"preview_unavailable" });
    const url = new URL(request.url);
    if (url.search || !["/pn2065-longdo-session-preview","/functions/v1/pn2065-longdo-session-preview"].includes(url.pathname))
      return answer(404, { error:"preview_unavailable" });
    if (request.method === "OPTIONS") return new Response(null, { status:204, headers });
    // This is a single immutable action; direction, pins and approval ID are never client inputs.
    if (request.method !== "POST" || request.body !== null)
      return answer(400, { error:"invalid_request" });
    const header = request.headers.get("Authorization") ?? "";
    const jwt = header.length <= 8192 && tokenPattern.exec(header)?.[1];
    if (!jwt) return answer(401, { error:"owner_session_required" });
    try {
      const actor = await verifySession(jwt);
      if (actor?.id !== ownerId || actor.is_anonymous !== false)
        return answer(403, { error:"owner_session_required" });
      let providerStatus = null;
      let called = false;
      const caller = createApprovedDetourLongdoCaller({
        enabled:"1", entitlementConfirmed:true, display:"authorized-longdo", forwardShortestTrial:true,
        verifyOwner:async()=>({ownerUid:"supabase-v1:"+actor.id}), loadApprovedRoute:async()=>pilot,
        consumeApproval:createPn2065ApprovalConsumer(rpc), getServerCredential,
        fetchProvider:async (url, opts)=>{
          if (called) throw new Error("already_attempted");
          called = true;
          const result = await fetchProvider(url, opts);
          providerStatus = result.status;
          return result;
        },
      });
      const results = await caller({request,operationId,direction:"FORWARD"});
      if (!results.length)
        return answer(called ? 502 : 409, {error:called?"provider_result_unavailable":"approval_unavailable",
          providerAttempted:called, providerStatus});
      return answer(200, { source:"Longdo", direction:"FORWARD", checkedAt:new Date().toISOString(),
        providerStatus, alternatives:results[0].alternatives });
    } catch { return answer(503, {error:"preview_unavailable"}); }
  };
}
