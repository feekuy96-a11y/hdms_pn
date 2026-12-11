// Copy only into the verified private Site worker, never into the HDMS web bundle.
// The existing native owner gate is injected; no identity or operation comes from the browser.
export const pn2065OwnerPath = "/api/owner/longdo-pn2065-preview";
const edgePath = "/functions/v1/hdms-owner-longdo-detour";
const audience = "hdms.owner.longdo.detour.preview.v1";
const action = "previewPn2065Longdo";
const enc = new TextEncoder();
const b64 = value => btoa(String.fromCharCode(...value)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const digest = async value => b64(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(value))));
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const header = b64(enc.encode(JSON.stringify({ alg:"EdDSA",typ:"HDMS-PN2065-OWNER-PROOF",v:1 })));
const reply = (status, data = { error: "preview_unavailable" }) =>
  Response.json(data, { status, headers: { "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff" } });
function exactOrigin(value) {
  try { const u = new URL(value); return u.protocol==="https:" && u.origin===value; } catch { return false; }
}

export function createPn2065OwnerRelay({ siteOrigin, edgeOrigin, verifyNativeOwner, fetchEdge=fetch,
  now=()=>Math.floor(Date.now()/1000) }) {
  const ready = exactOrigin(siteOrigin) && exactOrigin(edgeOrigin) && siteOrigin!==edgeOrigin && typeof verifyNativeOwner==="function";
  return async (request,env) => {
    if (!ready || env.HDMS_PN2065_SITE_PREVIEW_ENABLED!=="1") return reply(503);
    try {
      const url = new URL(request.url);
      if (request.method!=="POST" || url.origin!==siteOrigin || url.pathname!==pn2065OwnerPath || url.search ||
          request.body || request.headers.get("Origin")!==siteOrigin ||
          request.headers.get("Sec-Fetch-Site")!=="same-origin" || request.headers.has("OAI-Sites-Authorization"))
        return reply(403);
      const direction = request.headers.get("X-HDMS-Preview-Direction");
      if (direction !== "FORWARD" && direction !== "REVERSE") return reply(403);
      const owner = await verifyNativeOwner(request,env,siteOrigin);
      if (typeof owner?.nativeId!=="string" || !owner.nativeId || owner.nativeId.length>256) return reply(403);
      const { HDMS_PN2065_OWNER_ISSUER:iss, HDMS_PN2065_OWNER_SIGNER_PKCS8:signer,
        HDMS_PN2065_EDGE_INGRESS_JWT:ingress, HDMS_PN2065_OPERATION_ID:operationId } = env;
      if (!/^hdms-longdo-[a-z0-9.-]{1,60}$/.test(iss??"") || !/^[A-Za-z0-9+/]{32,160}={0,2}$/.test(signer??"") ||
          !/^[-_\w]+\.[-_\w]+\.[-_\w]+$/.test(ingress??"") || !uuid.test(operationId??"")) return reply(503);
      const role = JSON.parse(atob(ingress.split(".")[1].replaceAll("-","+").replaceAll("_","/"))).role;
      if (role!=="anon") return reply(503);
      const actor = await digest(JSON.stringify(["HDMS-PN2065-OWNER-V1",iss,siteOrigin,owner.nativeId]));
      const key = await crypto.subtle.importKey("pkcs8",Uint8Array.from(atob(signer),c=>c.charCodeAt(0)),{name:"Ed25519"},false,["sign"]);
      const body = JSON.stringify({action,operationId,direction}), iat = now();
      const payload = b64(enc.encode(JSON.stringify({iss,aud:audience,origin:siteOrigin,path:edgePath,action,actor,operationId,
        bodyHash:await digest(body),iat,exp:iat+15})));
      const message = header+"."+payload;
      const proof = message+"."+b64(new Uint8Array(await crypto.subtle.sign("Ed25519",key,enc.encode(message))));
      const response = await fetchEdge(edgeOrigin+edgePath,{method:"POST",headers:{"Content-Type":"application/json",
        "Cache-Control":"no-store","Authorization":"Bearer "+ingress,"X-HDMS-Owner-Assertion":proof},body,
        redirect:"error", signal:AbortSignal.timeout(24_000)});
      return response.status===200 ? reply(200,await response.json()) : reply(response.status===403?403:503);
    } catch { return reply(503); }
  };
}
