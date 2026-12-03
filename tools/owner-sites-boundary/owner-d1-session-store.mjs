// Native Sites D1 binding; no external DB URL, JWT or server-side token in rows.
import { b64, concat, digest, random, unb64, utf8 } from "./owner-private-web-crypto.mjs";

const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const noncePattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const ttlBoundary = "expires_at > unixepoch()";
const exists = row => row?.ok === 1;
function checked(value) {
  if (typeof value !== "string" || !keyPattern.test(value)) throw new Error("owner_store_invalid_input");
  return value;
}

export function createOwnerD1SessionStore({ db, encryptionKey, expectedNonceIssuer, ownerSubject, singleUse = {} }) {
  if (typeof db?.withSession !== "function" || !(encryptionKey instanceof Uint8Array) ||
      encryptionKey.length !== 32 || typeof expectedNonceIssuer !== "string" || !expectedNonceIssuer)
    throw new Error("invalid_owner_d1_configuration");
  const policies = new Map(Object.entries(singleUse).map(([scope, endsAt]) => {
    if (!/^[a-z0-9_-]{1,80}$/.test(scope) || !Number.isSafeInteger(endsAt) || endsAt<=0 || !ownerSubject)
      throw new Error("invalid_owner_one_use_scope");
    return [scope, endsAt];
  }));
  const secret = crypto.subtle.importKey("raw", encryptionKey, "AES-GCM", false, ["encrypt","decrypt"]);
  const aad = (key, expiry) => utf8(`hdms-owner-session-v1\0${key}\0${expiry}`);

  async function first(sql, ...args) {
    // Each call opens a new constraint: its first statement cannot read from a stale replica.
    try { return await db.withSession("first-primary").prepare(sql).bind(...args).first(); }
    catch { throw new Error("owner_d1_unavailable"); }
  }
  async function prune() {
    await first(`DELETE FROM hdms_owner_technical WHERE rowid IN (
      SELECT rowid FROM hdms_owner_technical WHERE expires_at<=unixepoch()
      ORDER BY expires_at LIMIT 16
    ) RETURNING 1 AS ok`);
  }
  async function writeOnce(namespace, key, expiry, sealed=null) {
    checked(key);
    if (!Number.isSafeInteger(expiry)) return false;
    return exists(await first(`INSERT INTO hdms_owner_technical(namespace,entry_key,expires_at,sealed)
      SELECT ?1,?2,?3,?4 WHERE ?3>unixepoch() AND ?3<=unixepoch()+?5
      ON CONFLICT(namespace,entry_key) DO NOTHING RETURNING 1 AS ok`,
    namespace,key,expiry,sealed,namespace==="nonce"?30:300));
  }
  async function issue(...args) {
    if (!await writeOnce(...args)) throw new Error("owner_d1_issue_rejected");
  }
  return {
    async reserveSend(subject) {
      if (typeof subject !== "string" || !subject || subject.length>160) return false;
      const key = await digest("owner-send\0"+subject);
      const won = exists(await first(`INSERT INTO hdms_owner_technical(namespace,entry_key,expires_at)
        VALUES('send',?1,unixepoch()+60)
        ON CONFLICT(namespace,entry_key) DO UPDATE SET expires_at=excluded.expires_at
        WHERE hdms_owner_technical.expires_at<=unixepoch() RETURNING 1 AS ok`, key));
      if (won) await prune();
      return won;
    },
    issueChallenge: (key, expiry) => issue("challenge",key,expiry),
    consumeChallenge: async key => exists(await first(`DELETE FROM hdms_owner_technical
      WHERE namespace='challenge' AND entry_key=?1 AND ${ttlBoundary} RETURNING 1 AS ok`,checked(key))),
    async issueSession(key, record) {
      checked(key);
      if (typeof record?.accessToken !== "string" || !Number.isSafeInteger(record.expiresAt))
        throw new Error("owner_store_invalid_credential");
      const credential = utf8(record.accessToken);
      if (credential.length<20 || credential.length>4096) throw new Error("owner_store_invalid_credential");
      const iv = random(12);
      const sealed = b64(concat([iv,new Uint8Array(await crypto.subtle.encrypt({ name:"AES-GCM",
        iv,additionalData:aad(key,record.expiresAt) },await secret,credential))]));
      await issue("session",key,record.expiresAt,sealed);
    },
    async readSession(key) {
      const row = await first(`SELECT expires_at AS expiresAt,sealed FROM hdms_owner_technical
        WHERE namespace='session' AND entry_key=?1 AND ${ttlBoundary}`,checked(key));
      if (row===null) return null;
      try {
        if (!Number.isSafeInteger(row?.expiresAt) || typeof row.sealed!=="string" || row.sealed.length>8192)
          throw new Error();
        const bytes=unb64(row.sealed);
        const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.subarray(0,12),additionalData:aad(key,row.expiresAt)},
          await secret,bytes.subarray(12));
        return { accessToken:new TextDecoder("utf-8",{fatal:true}).decode(plain), expiresAt:row.expiresAt };
      } catch { throw new Error("owner_store_invalid_record"); }
    },
    deleteSession: async key => exists(await first(`DELETE FROM hdms_owner_technical
      WHERE namespace='session' AND entry_key=?1 RETURNING 1 AS ok`,checked(key))),
    reserveNonce: async ({issuer,nonce,expiresAt}) => issuer===expectedNonceIssuer &&
      typeof nonce==="string" && noncePattern.test(nonce) &&
      await writeOnce("nonce",await digest(`broker-nonce\0${issuer}\0${nonce.toLowerCase()}`),expiresAt),
    async reserveSingleNativeRequest(subject, scope) {
      const deadline=policies.get(scope);
      if (!deadline || subject!==ownerSubject) return false;
      // Stable scope survives code/signature/key generations; no periodic reset.
      // A pruned marker cannot authenticate after the original absolute deadline.
      const key=await digest("owner-native-one-use\0"+scope);
      return exists(await first(`INSERT INTO hdms_owner_technical(namespace,entry_key,expires_at)
        SELECT 'one_use',?1,?2 WHERE ?2>unixepoch() AND ?2<=unixepoch()+604800
        ON CONFLICT(namespace,entry_key) DO NOTHING RETURNING 1 AS ok`, key, deadline));
    },
  };
}
