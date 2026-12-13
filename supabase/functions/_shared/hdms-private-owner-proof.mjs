// Web Crypto, shared by the managed Site server and detached Edge verifier. Never import in a browser bundle.
const utf8 = value => new TextEncoder().encode(value);
const decode = bytes => new TextDecoder("utf-8", { fatal:true }).decode(bytes);
const encode64 = bytes => btoa(Array.from(bytes, byte=>String.fromCharCode(byte)).join(""))
  .replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
function decode64(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("bad_encoding");
  const bytes=Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
  if (encode64(bytes)!==value) throw new Error("bad_encoding");
  return bytes;
}
const digest=async bytes=>encode64(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)));
const header=encode64(utf8(JSON.stringify({alg:"EdDSA",typ:"HDMS-OWNER-PROOF",v:1})));
const fields=["iss","origin","aud","path","action","actor","operationId","bodyHash","nonce","iat","exp"];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const opaque=/^[A-Za-z0-9_-]{43}$/;
const writes=new Set(["createDraft","updateDraftShared","saveDraftDirection"]);
const reads=new Set(["readDraft","listDrafts"]);
const maxBody=6*1024*1024;

function exactOrigin(value) {
  try {const url=new URL(value); return url.protocol==="https:" && url.origin===value;} catch {return false;}
}
function validConfig({siteOrigin,issuer,audience,path}) {
  return exactOrigin(siteOrigin) && typeof issuer==="string" && /^[a-z0-9._-]{1,96}$/.test(issuer) &&
    typeof audience==="string" && /^[a-z0-9._-]{1,96}$/.test(audience) &&
    typeof path==="string" && /^\/functions\/v1\/hdms-[a-z0-9-]{1,70}$/.test(path);
}

function scope(raw) {
  try {
    const data=JSON.parse(raw);
    if (!data || typeof data!=="object" || Array.isArray(data) ||
        ["actor","subject","ownerId"].some(field=>Object.hasOwn(data,field))) return null;
    if (writes.has(data.action) && typeof data.operationId==="string" && uuid.test(data.operationId))
      return {action:data.action,operationId:data.operationId};
    if (reads.has(data.action) && !Object.hasOwn(data,"operationId"))
      return {action:data.action,operationId:"-"};
    return null;
  } catch {return null;}
}

export async function opaqueOwnerActor({issuer,siteOrigin,ownerId}) {
  if (typeof ownerId!=="string" || !ownerId || ownerId.length>256) throw new Error("bad_owner");
  return digest(utf8(JSON.stringify(["HDMS-PRIVATE-OWNER-V1",issuer,siteOrigin,ownerId])));
}

const presentAge=t=>Number.isSafeInteger(t)&&t>0;
const json=(status,data)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const denied=()=>json(403,{error:"owner_proof_denied"});
async function boundedBody(request) {
  if (!request.body) return null;
  const reader=request.body.getReader(), chunks=[];
  let size=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>maxBody) {await reader.cancel();return null;}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  const all=new Uint8Array(size);
  let offset=0;
  for (const c of chunks) {all.set(c,offset);offset+=c.byteLength;}
  return all;
}

export function createManagedOwnerSigner(config) {
  const { enabled=false,nativeDispatchVerified=false,siteOrigin,issuer,audience,path,ownerId,
    getChatGPTUser,privateKey,now=()=>Math.floor(Date.now()/1000) }=config;
  const ready=enabled===true && nativeDispatchVerified===true && validConfig(config) &&
    typeof getChatGPTUser==="function" && typeof ownerId==="string" && ownerId.length>0 &&
    privateKey?.type==="private" && privateKey.algorithm?.name==="Ed25519";
  return async (request,rawBody) => {
    try {
      const source=new URL(request.url);
      if (!ready || request.method!=="POST" || source.origin!==siteOrigin || source.search ||
          source.pathname!=="/api/owner/split-drafts" ||
          request.headers.get("Origin")!==siteOrigin || request.headers.get("Sec-Fetch-Site")!=="same-origin" ||
          typeof rawBody!=="string" || rawBody.length>maxBody) return null;
      const serverUser=await getChatGPTUser();
      if (!serverUser || serverUser.userId!==ownerId) return null;
      const scoped=scope(rawBody), bytes=utf8(rawBody), iat=now();
      if (!scoped || bytes.length>maxBody || !presentAge(iat)) return null;
      const actor=await opaqueOwnerActor({issuer,siteOrigin,ownerId});
      const payload=encode64(utf8(JSON.stringify({iss:issuer,origin:siteOrigin,aud:audience,path,...scoped,
        actor,bodyHash:await digest(bytes),nonce:crypto.randomUUID(),iat,exp:iat+20})));
      const signed=header+"."+payload;
      const signature=await crypto.subtle.sign("Ed25519",privateKey,utf8(signed));
      return signed+"."+encode64(new Uint8Array(signature));
    } catch {return null;}
  };
}

export function createOwnerProofEdgeGuard(config) {
  const {enabled=false,siteOrigin,issuer,audience,path,expectedActor,publicKey,consumeNonce,invoke,
    now=()=>Math.floor(Date.now()/1000)}=config;
  const ready=enabled===true && validConfig(config) && typeof expectedActor==="string" && opaque.test(expectedActor) &&
    publicKey?.type==="public" && publicKey.algorithm?.name==="Ed25519" && typeof consumeNonce==="function" &&
    typeof invoke==="function";
  // Edge ingress may remove the fixed /functions/v1 prefix; no path aliases.
  const acceptedPaths=new Set([path,typeof path==="string"?path.slice("/functions/v1".length):null]);
  return async request=>{
    if (!ready) return json(503,{error:"owner_proof_unavailable"});
    let scopeData, payload, rawBody;
    try {
      const url=new URL(request.url);
      if (request.method!=="POST" || url.search || !acceptedPaths.has(url.pathname) ||
          request.headers.has("Origin") || request.headers.has("Sec-Fetch-Site") ||
          request.headers.get("Content-Type")!=="application/json") return denied();
      const token=request.headers.get("X-HDMS-Owner-Assertion")??"";
      if (token.length>2500) return denied();
      const parts=token.split(".");
      if (parts.length!==3 || parts[0]!==header || !/^[A-Za-z0-9_-]{86}$/.test(parts[2])) return denied();
      payload=JSON.parse(decode(decode64(parts[1])));
      if (!payload || Object.keys(payload).length!==fields.length || fields.some(k=>!Object.hasOwn(payload,k)) ||
          payload.iss!==issuer || payload.origin!==siteOrigin || payload.aud!==audience || payload.path!==path ||
          payload.actor!==expectedActor || !opaque.test(payload.bodyHash) || typeof payload.nonce!=="string" ||
          !uuid.test(payload.nonce)) return denied();
      const time=now();
      if (!presentAge(time) || !presentAge(payload.iat) || !presentAge(payload.exp) ||
          payload.iat>time+1 || payload.exp<=time || payload.exp<=payload.iat || payload.exp-payload.iat>20 ||
          !await crypto.subtle.verify("Ed25519",publicKey,decode64(parts[2]),utf8(parts[0]+"."+parts[1])))
        return denied();
      const bytes=await boundedBody(request);
      if (!bytes || await digest(bytes)!==payload.bodyHash) return denied();
      rawBody=decode(bytes);
      scopeData=scope(rawBody);
      if (!scopeData || payload.action!==scopeData.action || payload.operationId!==scopeData.operationId) return denied();
      if (payload.exp<=now() || await consumeNonce({issuer,nonce:payload.nonce,expiresAt:payload.exp})!==true)
        return denied();
    } catch {return denied();}
    try {
      return await invoke({actor:expectedActor,...scopeData,rawBody});
    } catch {return json(503,{error:"owner_operation_unavailable"});}
  };
}

/** At the Edge, inject only the dedicated server Supabase client's RPC method, never a browser client. */
export function createOwnerNonceConsumer(serverRpc) {
  if (typeof serverRpc!=="function") throw new Error("owner_nonce_store_unavailable");
  return async ({issuer,nonce,expiresAt})=>{
    try {
      const result=await serverRpc("hdms_consume_owner_request_nonce",{
        p_issuer:issuer,p_nonce:nonce,p_expires_at:expiresAt,
      });
      return !result?.error && result?.data===true;
    } catch {return false;}
  };
}
