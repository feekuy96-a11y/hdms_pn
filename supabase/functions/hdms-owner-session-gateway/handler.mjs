// Isolated server-to-server adapter. No CORS; not mounted by app or default CI.
const ingressPaths = new Set(["/functions/v1/hdms-owner-session-gateway","/hdms-owner-session-gateway"]);
const idPattern = /^[A-Za-z0-9_-]{43}$/;
const operations = new Set(["reserve_send","issue_challenge","issue_session","reserve_nonce",
  "consume_challenge","read_session","delete_session"]);
const text = new TextEncoder();
const reply = (status, body) => Response.json(body, { status, headers: {
  "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff",
} });
const decode = value => Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0));
const encode = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const json = value => JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(decode(value)));

export function createOwnerSessionGateway({ expectedIssuer, expectedAudience, assertionKey, rpc, now = () => Math.floor(Date.now()/1000) }) {
  if (typeof expectedIssuer !== "string" || !expectedIssuer || typeof expectedAudience !== "string" || !expectedAudience ||
      !(assertionKey instanceof Uint8Array) || assertionKey.length !== 32 || typeof rpc !== "function")
    throw new Error("owner_gateway_unavailable");
  const key = crypto.subtle.importKey("raw", assertionKey, {name:"HMAC",hash:"SHA-256"}, false, ["verify"]);
  return async request => {
    try {
      const url = new URL(request.url);
      if (url.search || !ingressPaths.has(url.pathname) || request.method !== "POST") return reply(404,{error:"not_found"});
      if (request.headers.has("Origin") || request.headers.has("Sec-Fetch-Site")) return reply(403,{error:"denied"});
      const auth = request.headers.get("Authorization") ?? "";
      const parts = /^Bearer ([A-Za-z0-9_-]{1,250})\.([A-Za-z0-9_-]{1,850})\.([A-Za-z0-9_-]{43})$/.exec(auth);
      if (!parts) return reply(401,{error:"denied"});
      const [,protectedPart,payloadPart,signature] = parts;
      const header = json(protectedPart), claims = json(payloadPart), time = now();
      if (header?.alg !== "HS256" || header.typ !== "JWT" || Object.keys(header).length !== 2 ||
          claims?.iss !== expectedIssuer || claims.aud !== expectedAudience || typeof claims.bodyHash !== "string" || !idPattern.test(claims.bodyHash) || claims.role !== "hdms_owner_session_executor" ||
          !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) || claims.iat > time+1 ||
          claims.exp <= time || claims.exp <= claims.iat || claims.exp-claims.iat > 20 ||
          !await crypto.subtle.verify("HMAC",await key,decode(signature),text.encode(protectedPart+"."+payloadPart)))
        return reply(401,{error:"denied"});
      if (request.headers.get("content-type") !== "application/json" || !request.body) return reply(400,{error:"invalid_request"});
      const reader = request.body.getReader();
      let size = 0;
      const chunks = [];
      try {
        while (true) {
          const {done,value} = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 9000) { await reader.cancel(); return reply(400,{error:"invalid_request"}); }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      const bytes = new Uint8Array(size);
      let offset=0;
      for(const chunk of chunks) { bytes.set(chunk,offset); offset+=chunk.length; }
      const actualHash = encode(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)));
      if (actualHash !== claims.bodyHash) return reply(401,{error:"denied"});
      const args = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
      if (!operations.has(args?.p_op) || typeof args.p_key !== "string" || !idPattern.test(args.p_key) ||
          !Object.hasOwn(args,"p_sealed") || !Object.hasOwn(args,"p_exp") ||
          (args.p_sealed !== null && (typeof args.p_sealed !== "string" || args.p_sealed.length > 8192)) ||
          (args.p_exp !== null && !Number.isSafeInteger(args.p_exp)) || Object.keys(args).length !== 4)
        return reply(400,{error:"invalid_request"});
      return reply(200,await rpc(args));
    } catch { return reply(503,{error:"owner_gateway_unavailable"}); }
  };
}
