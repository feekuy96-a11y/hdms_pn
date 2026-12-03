// Source-only store interface for #269 and nonce reservation for #266; never bundle into Pages.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const sealedPattern = /^[A-Za-z0-9_-]{64,8192}$/;
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const hash = value => createHash("sha256").update(value).digest("base64url");

export function createOwnerSessionRpcStore({
  gatewayOrigin, getServiceAssertion, encryptionKey, expectedNonceIssuer,
  allowDisposableLoopback = false, fetchImpl = fetch,
}) {
  const url = new URL(gatewayOrigin);
  const disposable = allowDisposableLoopback && url.protocol === "http:" && url.hostname === "127.0.0.1";
  if ((!disposable && url.protocol !== "https:") || url.origin !== gatewayOrigin ||
      !(encryptionKey instanceof Uint8Array) || encryptionKey.length !== 32 ||
      typeof getServiceAssertion !== "function" || !expectedNonceIssuer)
    throw new Error("invalid_owner_store_configuration");
  const secret = Buffer.from(encryptionKey);
  const aad = (key, expiry) => Buffer.from(`hdms-owner-session-v1\0${key}\0${expiry}`);

  function seal(key, expiry, credential) {
    if (typeof credential !== "string" || !credential || Buffer.byteLength(credential) > 4096)
      throw new Error("owner_store_invalid_credential");
    const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", secret, iv);
    cipher.setAAD(aad(key, expiry));
    return Buffer.concat([iv, cipher.update(credential, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url");
  }
  function open(key, expiry, encoded) {
    if (!sealedPattern.test(encoded)) throw new Error("owner_store_invalid_record");
    const wire = Buffer.from(encoded, "base64url");
    if (wire.toString("base64url") !== encoded) throw new Error("owner_store_invalid_record");
    const cipher = createDecipheriv("aes-256-gcm", secret, wire.subarray(0,12));
    cipher.setAAD(aad(key, expiry));
    cipher.setAuthTag(wire.subarray(-16));
    return Buffer.concat([cipher.update(wire.subarray(12,-16)), cipher.final()]).toString("utf8");
  }
  async function rpc(op, key, expiry = null, sealed = null) {
    if (!keyPattern.test(key) || (expiry !== null && !Number.isSafeInteger(expiry)))
      throw new Error("owner_store_invalid_input");
    try {
      const token = await getServiceAssertion();
      if (typeof token !== "string" || !token) throw new Error();
      const result = await fetchImpl(gatewayOrigin + "/rpc/hdms_owner_session_store", {
        method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
        headers: { authorization: "Bearer " + token, "content-type": "application/json",
          "accept": "application/json" },
        body: JSON.stringify({ p_op: op, p_key: key, p_exp: expiry, p_sealed: sealed }),
      });
      if (!result.ok) throw new Error();
      return await result.json();
    } catch {
      throw new Error("owner_store_unavailable"); // No gateway/credential/body echoed.
    }
  }
  const issue = async (...args) => {
    if (await rpc(...args) !== true) throw new Error("owner_store_issue_rejected");
  };
  return {
    reserveSend: async (subject, now) => await rpc("reserve_send", hash("owner-send\0" + subject), now + 60) === true,
    issueChallenge: (key, expiry) => issue("issue_challenge", key, expiry),
    consumeChallenge: async key => await rpc("consume_challenge", key) === true,
    issueSession: (key, record) => issue("issue_session", key, record.expiresAt, seal(key, record.expiresAt, record.accessToken)),
    async readSession(key) {
      const record = await rpc("read_session", key);
      if (record === null) return null;
      if (!Number.isSafeInteger(record?.expiresAt) || typeof record?.sealed !== "string")
        throw new Error("owner_store_invalid_record");
      try { return { accessToken: open(key, record.expiresAt, record.sealed), expiresAt: record.expiresAt }; }
      catch { throw new Error("owner_store_invalid_record"); }
    },
    deleteSession: key => rpc("delete_session", key),
    reserveNonce: async ({ issuer, nonce, expiresAt }) => issuer === expectedNonceIssuer && uuid.test(nonce) &&
      await rpc("reserve_nonce", hash(`broker-nonce\0${issuer}\0${nonce.toLowerCase()}`), expiresAt) === true,
  };
}
