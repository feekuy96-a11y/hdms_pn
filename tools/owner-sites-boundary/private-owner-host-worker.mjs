// Private-host runtime entry. Not mounted or deployed by this repository.
import { createPrivateOwnerSession, createGoTrueOwnerAuth } from "./private-owner-session.mjs";
import { createOwnerD1SessionStore } from "./owner-d1-session-store.mjs";
import { createOwnerSessionRpcStore } from "./owner-session-rpc-store.mjs";
import { b64, digest, hmac, hmacKey, unb64, utf8 } from "./owner-private-web-crypto.mjs";

const loopback = host => ["localhost", "127.0.0.1", "[::1]"].includes(host);
const scoped = role => role === "hdms_owner_session_executor";
const antiCache = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const unavailable = () => Response.json({ error:"owner_access_unavailable" }, { status:503, headers:antiCache });
const route = /^\/api\/owner\/session\/(?:request|verify|status|logout)$/;
const safeSiteUid = /^[0-9a-f-]{36}$/i;
function origin(value, disposable, httpsOnly) {
  const u = new URL(value);
  if (u.origin !== value || (u.protocol !== "https:" && (httpsOnly || !disposable || u.protocol !== "http:")) ||
      (!disposable && loopback(u.hostname))) throw new Error("invalid_owner_host_origin");
  return value;
}

export function createOwnerPrivateHost(env, { disposable = false, testNoSendOtp, now = () => Math.floor(Date.now()/1000) } = {}) {
  if (env?.HDMS_OWNER_PRIVATE_SESSION_ENABLED !== "1" || (testNoSendOtp && !disposable)) throw new Error("private_session_disabled");
  const site = origin(env.HDMS_OWNER_PRIVATE_SITE_ORIGIN, disposable, true);
  const authOrigin = origin(env.HDMS_OWNER_AUTH_ORIGIN, disposable, false);
  if (site===authOrigin || /(^|\.)github\.io$/i.test(new URL(site).hostname) ||
      !safeSiteUid.test(env.HDMS_OWNER_AUTH_UID ?? "") || typeof env.HDMS_OWNER_AUTH_EMAIL !== "string" ||
      !/^[^\s@]+@[^\s@]+$/.test(env.HDMS_OWNER_AUTH_EMAIL) || !env.HDMS_OWNER_AUTH_PUBLIC_KEY ||
      !env.HDMS_OWNER_STORE_ISSUER) throw new Error("invalid_owner_host_configuration");
  const cookieKey = unb64(env.HDMS_OWNER_SESSION_COOKIE_KEY);
  const encryptionKey = unb64(env.HDMS_OWNER_STORE_ENCRYPTION_KEY);
  if (cookieKey.length!==32 || encryptionKey.length!==32 || b64(cookieKey)===b64(encryptionKey))
    throw new Error("invalid_owner_host_key_configuration");

  let store;
  if (env.HDMS_OWNER_STORE_TRANSPORT==="D1_NATIVE") {
    store=createOwnerD1SessionStore({db:env.DB,encryptionKey,expectedNonceIssuer:env.HDMS_OWNER_STORE_ISSUER});
  } else {
    const storeOrigin=origin(env.HDMS_OWNER_STORE_ORIGIN,disposable,false);
    if (new Set([site,authOrigin,storeOrigin]).size!==3 || !env.HDMS_OWNER_STORE_AUDIENCE || !scoped(env.HDMS_OWNER_STORE_ROLE))
      throw new Error("invalid_owner_host_configuration");
    const gatewayKey=unb64(env.HDMS_OWNER_STORE_ASSERTION_KEY);
    if (gatewayKey.length!==32 || [b64(cookieKey),b64(encryptionKey)].includes(b64(gatewayKey)))
      throw new Error("invalid_owner_host_key_configuration");
    const signer=hmacKey(gatewayKey);
    const getServiceAssertion=async raw=>{
      const issued=Math.floor(Date.now()/1000);
      const signed=b64(utf8(JSON.stringify({alg:"HS256",typ:"JWT"})))+"."+b64(utf8(JSON.stringify({
        iss:env.HDMS_OWNER_STORE_ISSUER,aud:env.HDMS_OWNER_STORE_AUDIENCE,role:"hdms_owner_session_executor",
        iat:issued,exp:issued+20,bodyHash:await digest(raw),
      })));
      return signed+"."+await hmac(signer,signed);
    };
    store=createOwnerSessionRpcStore({gatewayOrigin:storeOrigin,encryptionKey,getServiceAssertion,
      expectedNonceIssuer:env.HDMS_OWNER_STORE_ISSUER,allowDisposableLoopback:disposable,
      transport:env.HDMS_OWNER_STORE_TRANSPORT ?? "POSTGREST"});
  }
  const provider = createGoTrueOwnerAuth({ origin:authOrigin, key:env.HDMS_OWNER_AUTH_PUBLIC_KEY,
    sendDisabled:env.HDMS_OWNER_OTP_SEND_ENABLED !== "1", allowDisposableLoopback:disposable });
  const auth = testNoSendOtp ? { ...provider, requestOtp:testNoSendOtp } : provider;
  return Object.freeze(createPrivateOwnerSession({ origin:site, ownerSubject:env.HDMS_OWNER_AUTH_UID,
    ownerEmail:env.HDMS_OWNER_AUTH_EMAIL, cookieKey, store, auth, now }));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!route.test(url.pathname)) return Response.json({ error:"not_found" }, { status:404, headers:antiCache });
    try {
      if (url.origin !== env?.HDMS_OWNER_PRIVATE_SITE_ORIGIN) return unavailable();
      return await createOwnerPrivateHost(env).handleOwnerSession(request);
    } catch { return unavailable(); }
  },
};
