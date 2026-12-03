// Testable *reference only* for a separate backend service trust path.
// Not imported by the Sites Worker, and it has no access to any deployed keys.
import { normalizeScope } from "./worker.mjs";

const enc = new TextEncoder();
const MAX_TTL_SECONDS = 30;
const nonceShape = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const hex = bytes => [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
const digest = async body => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(body))));
const stableKeys = ["version","issuer","audience","intent","subject","nonce","iat","exp","action","resource","direction","bodyHash"];
const serialize = claims => enc.encode(JSON.stringify(stableKeys.map(k => claims[k])));

const splitContract = Object.freeze({ intent: "hdms_owner_split_draft", normalizeScope });

function scope(body, contract) {
  if (typeof body !== "string" || body.length > 6 * 1024 * 1024) return null;
  try { return contract.normalizeScope(JSON.parse(body)); } catch { return null; }
}

export async function signIsolatedBrokerAssertion({ issuer, audience, subject, nonce, now, key, rawBody, contract = splitContract }) {
  const scoped = scope(rawBody, contract);
  if (!scoped || !nonceShape.test(nonce) || !Number.isSafeInteger(now)) throw new Error("invalid_request");
  const claims = { version: 1, issuer, audience, intent: contract.intent, subject, nonce, iat: now,
    exp: now + MAX_TTL_SECONDS, ...scoped, bodyHash: await digest(rawBody) };
  const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", key, serialize(claims)));
  return { claims, signature };
}

export async function verifyIsolatedBrokerAssertion({
  assertion, rawBody, issuer, audience, expectedSubject, now, publicKey, reserveNonce, authorizeResource, contract = splitContract,
}) {
  // A real receiver must select its own expected issuer/audience/subject/key at server startup.
  // The caller must provide a durable, linearizable, expiry-aware reserve operation per issuer+nonce;
  // an in-memory map or eventually consistent cache is not safe for distributed deployment.
  try {
    const claims = assertion?.claims;
    if (!claims || Object.keys(claims).length !== stableKeys.length || stableKeys.some(k => !Object.hasOwn(claims,k)) ||
        claims.version !== 1 || claims.issuer !== issuer || claims.audience !== audience ||
        claims.intent !== contract.intent || !expectedSubject || claims.subject !== expectedSubject ||
        typeof claims.nonce !== "string" || !nonceShape.test(claims.nonce) ||
        !Number.isSafeInteger(now) || !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) ||
        claims.iat > now || claims.exp <= now || claims.exp <= claims.iat || claims.exp - claims.iat > MAX_TTL_SECONDS ||
        !(assertion.signature instanceof Uint8Array) || assertion.signature.byteLength !== 64) return false;
    const scoped = scope(rawBody, contract);
    if (!scoped || scoped.action !== claims.action || scoped.resource !== claims.resource || scoped.direction !== claims.direction ||
        await digest(rawBody) !== claims.bodyHash ||
        !await crypto.subtle.verify("Ed25519", publicKey, assertion.signature, serialize(claims))) return false;
    if (!await reserveNonce({ issuer, nonce: claims.nonce, expiresAt: claims.exp })) return false;
    return Boolean(await authorizeResource({ subject: expectedSubject, ...scoped }));
  } catch {
    return false; // Fail closed on crypto, idempotency store or authorization outage.
  }
}
