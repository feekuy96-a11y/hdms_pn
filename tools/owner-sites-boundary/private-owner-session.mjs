// Source-only shared private-host boundary. Nothing imports or mounts it in a Site or Pages.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const sidName = "__Host-hdms-owner-session";
const codeName = "__Host-hdms-owner-challenge";
const ttl = 5 * 60;
const idShape = /^[A-Za-z0-9_-]{43}$/;
const bounded = 256;
const digest = value => createHash("sha256").update(value).digest("base64url");
const id = () => randomBytes(32).toString("base64url");
const presentCookie = (name, value, maxAge) =>
  `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`;
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const reply = (status, body, cookies = []) => {
  const result = new Headers(headers);
  for (const cookie of cookies) result.append("Set-Cookie", cookie);
  return Response.json(body, { status, headers: result });
};
const denied = () => reply(401, { authenticated: false });

function readCookie(request, name) {
  const values = (request.headers.get("cookie") ?? "").split(";")
    .map(value => value.trim()).filter(value => value.startsWith(name + "="));
  return values.length === 1 ? values[0].slice(name.length + 1) : null;
}

async function smallJSON(request) {
  if (request.headers.get("content-type")?.split(";", 1)[0].toLowerCase().trim() !== "application/json" || !request.body)
    return null;
  const reader = request.body.getReader(), chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > bounded) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch { return null; }
  finally { reader.releaseLock(); }
}

export function createPrivateOwnerSession({ origin, ownerSubject, ownerEmail, cookieKey, store, auth, now = () => Math.floor(Date.now() / 1000) }) {
  const fixedOrigin = new URL(origin);
  if (fixedOrigin.protocol !== "https:" || fixedOrigin.origin !== origin || !ownerSubject || !ownerEmail ||
      !(cookieKey instanceof Uint8Array) || cookieKey.length !== 32) throw new Error("invalid_private_session_configuration");

  const sign = (name, value) => createHmac("sha256", cookieKey).update(origin + "\0" + name + "\0" + value).digest();
  const encode = (name, value) => `${value}.${sign(name, value).toString("base64url")}`;
  function keyFor(request, name) {
    const parts = readCookie(request, name)?.split(".") ?? [];
    const [value, mac] = parts;
    if (parts.length !== 2 || !idShape.test(value) || !idShape.test(mac)) return null;
    const bytes = Buffer.from(mac, "base64url");
    return bytes.toString("base64url") === mac && timingSafeEqual(bytes, sign(name, value)) ? digest(value) : null;
  }

  async function verifyOwnerSession(request) {
    try {
      if (new URL(request.url).origin !== origin) return null;
      const method = request.method;
      if (method !== "GET" && (method !== "POST" || request.headers.get("origin") !== origin ||
          request.headers.get("sec-fetch-site") !== "same-origin")) return null;
      const key = keyFor(request, sidName);
      if (!key) return null;
      const record = await store.readSession(key);
      if (!record || record.expiresAt <= now()) return null;
      const current = await auth.getUser(record.accessToken);
      return current?.id === ownerSubject && !current.banned_until ? { subject: ownerSubject } : null;
    } catch { return null; }
  }

  async function handleOwnerSession(request) {
    const url = new URL(request.url);
    if (url.origin !== origin || url.search) return denied();
    const action = url.pathname.match(/^\/api\/owner\/session\/(request|verify|status|logout)$/)?.[1];
    if (!action) return reply(404, { error: "not_found" });
    if (action === "status")
      return request.method === "GET" ? reply(200, { authenticated: !!await verifyOwnerSession(request) }) : denied();
    if (request.method !== "POST" || request.headers.get("origin") !== origin ||
        request.headers.get("sec-fetch-site") !== "same-origin") return denied();
    const body = await smallJSON(request);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1) return denied();
    try {
      if (action === "request") {
        if (body.send !== true || !await store.reserveSend(ownerSubject, now())) return denied();
        const value = id();
        await store.issueChallenge(digest(value), now() + ttl);
        await auth.requestOtp(ownerEmail); // requires deliberate user POST; never a status/GET side effect.
        return reply(202, { accepted: true }, [presentCookie(codeName, encode(codeName, value), ttl)]);
      }
      if (action === "logout") {
        if (body.confirm !== true) return denied();
        const key = keyFor(request, sidName);
        if (key) await store.deleteSession(key);
        return reply(200, { authenticated: false }, [presentCookie(sidName, "", 0)]);
      }
      const challenge = keyFor(request, codeName);
      if (typeof body.code !== "string" || !/^\d{6}$/.test(body.code) || !challenge ||
          !await store.consumeChallenge(challenge, now())) return denied();
      const provider = await auth.verifyOtp(ownerEmail, body.code);
      const accessToken = provider?.access_token;
      if (typeof accessToken !== "string" || provider.user?.id !== ownerSubject ||
          !Number.isSafeInteger(provider.expires_at)) return denied();
      const expiresAt = Math.min(provider.expires_at, now() + ttl);
      if (expiresAt <= now()) return denied();
      const user = await auth.getUser(accessToken);
      if (user?.id !== ownerSubject || user.banned_until) return denied();
      const oldKey = keyFor(request, sidName);
      if (oldKey) await store.deleteSession(oldKey);
      const value = id();
      await store.issueSession(digest(value), { accessToken, expiresAt });
      return reply(200, { authenticated: true }, [presentCookie(sidName, encode(sidName, value), expiresAt - now()),
        presentCookie(codeName, "", 0)]);
    } catch { return denied(); }
  }
  return { verifyOwnerSession, handleOwnerSession };
}

export function createGoTrueOwnerAuth({ origin, key, sendDisabled = true, allowDisposableLoopback = false, fetchImpl = fetch }) {
  const url = new URL(origin);
  const local = allowDisposableLoopback && url.protocol === "http:" && url.hostname === "127.0.0.1";
  if ((!local && url.protocol !== "https:") || url.origin !== origin || !key)
    throw new Error("invalid_private_auth_origin");
  async function call(path, body, token) {
    const r = await fetchImpl(origin + "/auth/v1/" + path, {
      method: body ? "POST" : "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
      headers: { apikey: key, ...(body ? { "content-type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!r.ok) throw new Error("private_auth_unavailable");
    return r.json();
  }
  return {
    requestOtp(email) {
      if (sendDisabled) throw new Error("mail_disabled");
      return call("otp", { email, create_user: false });
    },
    verifyOtp: (email, code) => call("verify", { email, token: code, type: "email" }),
    getUser: token => call("user", null, token),
  };
}
