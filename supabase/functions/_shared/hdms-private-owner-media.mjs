// Server-only split thumbnail relay. Browser GET remains an ordinary same-origin image request.
import { opaqueOwnerActor } from "./hdms-private-owner-proof.mjs";
const issuer="hdms-owner-private-site", audience="hdms-owner-split-media";
const edgePath="/functions/v1/hdms-owner-split-media", sitePath="/api/owner/split-media/";
const refShape=/^[A-Za-z0-9_-]{32,64}$/u;
const draftShape=/^D2-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const types=new Set(["image/jpeg","image/png","image/webp"]);
const maxBytes=6*1024*1024;
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
  "Cross-Origin-Resource-Policy":"same-origin","X-Robots-Tag":"noindex, nofollow",
  "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'"};
const denied=()=>Response.json({error:"private_media_unavailable"},{status:404,headers});
const utf8=value=>new TextEncoder().encode(value);
const b64=bytes=>btoa(Array.from(bytes,byte=>String.fromCharCode(byte)).join(""))
  .replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const pack=value=>b64(utf8(JSON.stringify(value)));
const header=pack({alg:"EdDSA",typ:"HDMS-OWNER-PROOF",v:1});
function exactOrigin(value) {
  try {const url=new URL(value);return url.protocol==="https:" && url.origin===value;} catch{return false;}
}
function originImage(request,siteOrigin) {
  const url=new URL(request.url);
  if(request.method!=="GET" || url.origin!==siteOrigin || url.search || !url.pathname.startsWith(sitePath) ||
     request.headers.get("Sec-Fetch-Site")!=="same-origin" || request.headers.get("Sec-Fetch-Mode")!=="no-cors" ||
     request.headers.get("Sec-Fetch-Dest")!=="image" ||
     (request.headers.has("Origin") && request.headers.get("Origin")!==siteOrigin)) return null;
  const ref=url.pathname.slice(sitePath.length);
  return refShape.test(ref) && !ref.endsWith("\n") ? ref : null;
}
async function boundedImage(response) {
  const contentType=response.headers.get("Content-Type");
  const declared=response.headers.get("Content-Length");
  if (response.status!==200 || !types.has(contentType) || !response.body ||
      (declared!==null && (!/^\d+$/.test(declared) || Number(declared)>maxBytes))) {
    await response.body?.cancel();return denied();
  }
  const reader=response.body.getReader(), chunks=[];
  let size=0;
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done) break;
      size+=value.byteLength;
      if(size>maxBytes){await reader.cancel();return denied();}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  if (!size) return denied();
  return new Response(new Blob(chunks,{type:contentType}),{status:200,headers:{...headers,"Content-Type":contentType}});
}

/**
 * Inject request-context native identity and authoritative opaque-reference lookup. #283's existing
 * Edge verifier checks this dedicated audience/path atomically before its exact revision/slot read.
 */
export function createManagedOwnerMediaRelay({enabled=false,nativeDispatchVerified=false,siteOrigin,edgeOrigin,
  ownerId,getChatGPTUser,readOpaqueBinding,privateKey,fetchEdge=fetch,now=()=>Date.now()}) {
  const ready=enabled===true && nativeDispatchVerified===true && exactOrigin(siteOrigin) && exactOrigin(edgeOrigin) &&
    siteOrigin!==edgeOrigin && typeof ownerId==="string" && ownerId.length>0 && ownerId.length<=256 &&
    typeof getChatGPTUser==="function" && typeof readOpaqueBinding==="function" &&
    privateKey?.type==="private" && privateKey.algorithm?.name==="Ed25519" && typeof fetchEdge==="function";
  return async request=>{
    try {
      if (!ready) return denied();
      const ref=originImage(request,siteOrigin);
      if(!ref) return denied();
      const user=await getChatGPTUser();
      if (user?.userId!==ownerId) return denied();
      const actor=await opaqueOwnerActor({issuer,siteOrigin,ownerId});
      const binding=await readOpaqueBinding(ref);
      const current=now();
      if(!binding || binding.subject!==actor || typeof binding.detourId!=="string" || !draftShape.test(binding.detourId) ||
        !Number.isSafeInteger(binding.revision) || binding.revision<1 ||
        !["ab","ba"].includes(binding.direction) || !["start","end"].includes(binding.slot) ||
        !Number.isSafeInteger(binding.expires) || !Number.isSafeInteger(current) ||
        binding.expires<=current) return denied();
      const raw=JSON.stringify({action:"readDraft",detourId:binding.detourId,
        media:{revision:binding.revision,direction:binding.direction,slot:binding.slot}});
      const iat=Math.floor(current/1000), exp=Math.min(iat+20,Math.floor(binding.expires/1000));
      if(exp<=iat) return denied();
      const payload=pack({iss:issuer,origin:siteOrigin,aud:audience,path:edgePath,action:"readDraft",
        actor,operationId:"-",bodyHash:b64(new Uint8Array(await crypto.subtle.digest("SHA-256",utf8(raw)))),
        nonce:crypto.randomUUID(),iat,exp});
      const signature=b64(new Uint8Array(await crypto.subtle.sign("Ed25519",privateKey,utf8(header+"."+payload))));
      // The browser GET is never rewritten or re-signed by fabricating browser request headers.
      const downstream=await fetchEdge(edgeOrigin+edgePath,{method:"POST",headers:{"Content-Type":"application/json",
        "X-HDMS-Owner-Assertion":header+"."+payload+"."+signature},body:raw,redirect:"error",
        cache:"no-store",signal:AbortSignal.timeout(8000)});
      return await boundedImage(downstream);
    } catch{return denied();}
  };
}
