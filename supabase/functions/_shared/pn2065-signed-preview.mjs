// Private owner ingress for the one approved PN.2065 pilot. Never import on the client.
// Caller owns platform JWT, dedicated Ed25519 key, trusted origin, and actual Supabase RPC.
import { createApprovedDetourLongdoCaller } from "./approved-detour-longdo-caller.mjs";
import { createPn2065ApprovalConsumer } from "./pn2065-longdo-approval-consumer.mjs";

const path = "/functions/v1/hdms-owner-longdo-detour";
const audience = "hdms.owner.longdo.detour.preview.v1";
const action = "previewPn2065Longdo";
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const opaque = /^[A-Za-z0-9_-]{43}$/;
const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const bytes = value => Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
const header = b64(enc.encode(JSON.stringify({ alg: "EdDSA", typ: "HDMS-PN2065-OWNER-PROOF", v: 1 })));
const fields = ["iss","aud","origin","path","action","actor","operationId","bodyHash","iat","exp"];
export const pilot = { routeId: "D-aa337c1d-536d-47ba-867a-292151263d2e", geometryRevision: 3,
  directionMode: "TWO_WAY", layout: "SHARED", forwardPins: [[101.489036,6.852032],[101.451627,6.781709]] };
const reply = (status, body = { error: "preview_unavailable" }) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

function validOrigin(value) {
  try { const u = new URL(value); return u.protocol === "https:" && u.origin === value; } catch { return false; }
}
async function smallBody(req) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let data = "", size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return data + decoder.decode();
      if ((size += value.length) > 256) { await reader.cancel(); return null; }
      data += decoder.decode(value, { stream: true });
    }
  } finally { reader.releaseLock(); }
}

export function createPn2065SignedPreview(options) {
  const { issuer, siteOrigin, expectedActor, publicKey, rpc, getServerCredential, fetchProvider } = options;
  const now = options.now ?? (() => Math.floor(Date.now()/1000));
  const ready = options.enabled === "1" && options.entitlementConfirmed === true && options.display === "authorized-longdo" &&
    /^hdms-longdo-[a-z0-9.-]{1,60}$/.test(issuer??"") && validOrigin(siteOrigin) && opaque.test(expectedActor??"") &&
    publicKey?.type === "public" && publicKey.algorithm?.name === "Ed25519" &&
    typeof rpc === "function" && typeof getServerCredential === "function";
  return async request => {
    if (!ready) return reply(503);
    try {
      const u = new URL(request.url);
      if (request.method !== "POST" || u.search || (u.pathname !== path && u.pathname !== "/hdms-owner-longdo-detour")
        || request.headers.has("Origin") || request.headers.has("Sec-Fetch-Site")
        || request.headers.get("Content-Type") !== "application/json") return reply(403);
      const token = request.headers.get("X-HDMS-Owner-Assertion")??"";
      if (token.length > 1700) return reply(403);
      const [h,p,s,...extra] = token.split(".");
      if (extra.length || h !== header || !/^[A-Za-z0-9_-]{1,1400}$/.test(p??"") ||
          !/^[A-Za-z0-9_-]{86}$/.test(s??"")) return reply(403);
      const proof = JSON.parse(dec.decode(bytes(p)));
      if (!proof || Object.keys(proof).length !== fields.length || fields.some(k=>!Object.hasOwn(proof,k)) ||
          proof.iss !== issuer || proof.aud !== audience || proof.origin !== siteOrigin || proof.path !== path ||
          proof.action !== action || proof.actor !== expectedActor || !uuid.test(proof.operationId) ||
          !opaque.test(proof.bodyHash) || !Number.isSafeInteger(proof.iat) || !Number.isSafeInteger(proof.exp) ||
          proof.iat > now()+1 || proof.exp <= now() || proof.exp <= proof.iat || proof.exp-proof.iat > 20 ||
          !await crypto.subtle.verify("Ed25519",publicKey,bytes(s),enc.encode(h+"."+p))) return reply(403);
      const body = await smallBody(request);
      if (!body || b64(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(body)))) !== proof.bodyHash ||
          proof.exp <= now()) return reply(403);
      const input = JSON.parse(body);
      if (!input || Object.keys(input).length !== 3 || input.action !== action ||
          input.operationId !== proof.operationId ||
          (input.direction !== "FORWARD" && input.direction !== "REVERSE")) return reply(403);
      const preview = createApprovedDetourLongdoCaller({
        enabled: "1", entitlementConfirmed: true, display: "authorized-longdo", getServerCredential, fetchProvider,
        verifyOwner: async () => ({ ownerUid: proof.actor }), loadApprovedRoute: async () => pilot,
        consumeApproval: createPn2065ApprovalConsumer(rpc),
      });
      const alternatives = await preview({ request, operationId: input.operationId, direction: input.direction });
      return alternatives.length ? reply(200,{alternatives}) : reply(503);
    } catch { return reply(403); }
  };
}
