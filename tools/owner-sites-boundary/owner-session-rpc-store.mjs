// Source-only store interface for #269 and nonce reservation for #266; never bundle into Pages.
import { b64, concat, digest as hash, random, unb64, utf8 } from "./owner-private-web-crypto.mjs";

const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const sealedPattern = /^[A-Za-z0-9_-]{64,8192}$/;
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export function createOwnerSessionRpcStore({
  gatewayOrigin, getServiceAssertion, encryptionKey, expectedNonceIssuer,
  allowDisposableLoopback = false, transport = "POSTGREST", fetchImpl = fetch,
}) {
  const url = new URL(gatewayOrigin);
  const rpcPath = transport === "POSTGREST" ? "/rpc/hdms_owner_session_store" :
    transport === "SUPABASE_EDGE" ? "/functions/v1/hdms-owner-session-gateway" : null;
  const disposable = allowDisposableLoopback && url.protocol === "http:" && url.hostname === "127.0.0.1";
  if (!rpcPath || (!disposable && url.protocol !== "https:") || url.origin !== gatewayOrigin ||
      !(encryptionKey instanceof Uint8Array) || encryptionKey.length !== 32 ||
      typeof getServiceAssertion !== "function" || !expectedNonceIssuer)
    throw new Error("invalid_owner_store_configuration");
  const secret = crypto.subtle.importKey("raw", encryptionKey, "AES-GCM", false, ["encrypt","decrypt"]);
  const aad = (key, expiry) => utf8(`hdms-owner-session-v1\0${key}\0${expiry}`);
  async function seal(key, expiry, credential) {
    if (typeof credential !== "string" || !credential || utf8(credential).length > 4096)
      throw new Error("owner_store_invalid_credential");
    const iv = random(12);
    const record = new Uint8Array(await crypto.subtle.encrypt({ name:"AES-GCM", iv, additionalData:aad(key, expiry) },
      await secret, utf8(credential)));
    return b64(concat([iv, record]));
  }
  async function open(key, expiry, encoded) {
    if (!sealedPattern.test(encoded)) throw new Error("owner_store_invalid_record");
    const wire = unb64(encoded);
    const plain = await crypto.subtle.decrypt({ name:"AES-GCM", iv:wire.subarray(0,12), additionalData:aad(key, expiry) },
      await secret, wire.subarray(12));
    return new TextDecoder("utf-8", { fatal:true }).decode(plain);
  }
  async function rpc(op, key, expiry = null, sealed = null) {
    if (!keyPattern.test(key) || (expiry !== null && !Number.isSafeInteger(expiry)))
      throw new Error("owner_store_invalid_input");
    try {
      const body = JSON.stringify({ p_op: op, p_key: key, p_exp: expiry, p_sealed: sealed });
      const token = await getServiceAssertion(body);
      if (typeof token !== "string" || !token) throw new Error();
      const result = await fetchImpl(gatewayOrigin + rpcPath, {
        method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
        headers: { authorization: "Bearer " + token, "content-type": "application/json",
          "accept": "application/json" },
        body,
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
    reserveSend: async (subject, now) => await rpc("reserve_send", await hash("owner-send\0" + subject), now + 60) === true,
    issueChallenge: (key, expiry) => issue("issue_challenge", key, expiry),
    consumeChallenge: async key => await rpc("consume_challenge", key) === true,
    issueSession: async (key, record) => issue("issue_session", key, record.expiresAt, await seal(key, record.expiresAt, record.accessToken)),
    async readSession(key) {
      const record = await rpc("read_session", key);
      if (record === null) return null;
      if (!Number.isSafeInteger(record?.expiresAt) || typeof record?.sealed !== "string")
        throw new Error("owner_store_invalid_record");
      try { return { accessToken: await open(key, record.expiresAt, record.sealed), expiresAt: record.expiresAt }; }
      catch { throw new Error("owner_store_invalid_record"); }
    },
    deleteSession: key => rpc("delete_session", key),
    reserveNonce: async ({ issuer, nonce, expiresAt }) => issuer === expectedNonceIssuer && uuid.test(nonce) &&
      await rpc("reserve_nonce", await hash(`broker-nonce\0${issuer}\0${nonce.toLowerCase()}`), expiresAt) === true,
  };
}
