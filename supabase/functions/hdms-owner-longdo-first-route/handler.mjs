// First owner-approved Longdo sample only. Do not mount on shared hdms-api.
import { createLongdoStaffRouteContract, isLongdoStaffCredential } from "../_shared/longdo-staff-route-contract.mts";

export const path="/functions/v1/hdms-owner-longdo-first-route";
export const audience="hdms.owner.longdo.first-route.v1";
export const action="previewLongdoPattaniFirst";
const headerText=JSON.stringify({alg:"EdDSA",typ:"HDMS-OWNER-LONGDO-PROOF",v:1});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid=v=>typeof v==="string"&&uuid.test(v);
const opaque=/^[a-zA-Z0-9_-]{43}$/;
const hex=/^[a-f0-9]{64}$/;
const utf8=value=>new TextEncoder().encode(value);
const fromBytes=value=>new TextDecoder("utf-8",{fatal:true}).decode(value);
const b64=value=>btoa(Array.from(value,b=>String.fromCharCode(b)).join("")).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
function bytes(value) {
  if (typeof value!=="string" || !/^[a-zA-Z0-9_-]+$/.test(value)) throw new Error("invalid");
  const result=Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
  if (b64(result)!==value) throw new Error("invalid");
  return result;
}
const head=b64(utf8(headerText));
const fields=["iss","origin","aud","path","action","actor","operationId","bodyHash","nonce","iat","exp"];
const exact=(value,names)=>value&&typeof value==="object"&&!Array.isArray(value)&&
  Object.keys(value).length===names.length&&names.every(k=>Object.hasOwn(value,k));
const digest=async input=>new Uint8Array(await crypto.subtle.digest("SHA-256",input));
const reply=(status,body)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
const deny=()=>reply(403,{error:"longdo_owner_request_denied"});
const no=()=>reply(503,{error:"longdo_preview_unavailable"});
const nowSeconds=()=>Math.floor(Date.now()/1000);

function point(input) {
  return Array.isArray(input)&&input.length===2&&input.every(Number.isFinite)&&
    input[0]>=100.8&&input[0]<=101.9&&input[1]>=6.4&&input[1]<=7;
}

export async function verifyFirstRouteConfiguration(json) {
  try {
    const cfg=JSON.parse(json);
    if (!exact(cfg,["a","b","evidenceA","evidenceB"])||!point(cfg.a)||!point(cfg.b)||
        JSON.stringify(cfg.a)===JSON.stringify(cfg.b)||
        ![cfg.evidenceA,cfg.evidenceB].every(v=>typeof v==="string"&&/^[a-zA-Z0-9._:-]{3,100}$/.test(v)))return null;
    // These evidence refs are trusted operator attestations, not automatic geocoding/proof.
    const sum=await digest(utf8(JSON.stringify(["PATTANI_DOH_TO_PATTANI_HOSPITAL_V1",
      cfg.a,cfg.b,cfg.evidenceA,cfg.evidenceB])));
    return { a:cfg.a,b:cfg.b,version:[...sum].map(x=>x.toString(16).padStart(2,"0")).join("") };
  } catch { return null; }
}

async function boundedBody(request) {
  const reader=request.body?.getReader();
  if(!reader)throw new Error("invalid");
  const chunks=[];let length=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      if(length>1024){await reader.cancel();throw new Error("invalid");}
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const all=new Uint8Array(length);let at=0;
  for(const c of chunks){all.set(c,at);at+=c.byteLength;}
  return all;
}

export function createFirstLongdoEdgeBridge({ enabled, entitlementConfirmed, imageryConfirmed, pinsConfirmed,
  siteOrigin, issuer, actor, publicKey, getVerifiedRoute, consumeApproval, getServerCredential, fetchProvider, now=nowSeconds }) {
  const validOrigin=()=>{try{return new URL(siteOrigin).origin===siteOrigin&&siteOrigin.startsWith("https://");}catch{return false;}};
  return async request=>{
    if (enabled!==true||entitlementConfirmed!==true||imageryConfirmed!==true||pinsConfirmed!==true||
        !validOrigin()||typeof issuer!=="string"||!/^hdms-longdo-[a-z0-9.-]{1,60}$/.test(issuer)||
        typeof actor!=="string"||!opaque.test(actor)||publicKey?.type!=="public"||publicKey.algorithm?.name!=="Ed25519"||
        typeof consumeApproval!=="function"||typeof getVerifiedRoute!=="function"||typeof getServerCredential!=="function")return no();

    try {
      const url=new URL(request.url);
      if (request.method!=="POST"||url.search||![path,"/hdms-owner-longdo-first-route"].includes(url.pathname)||
          request.headers.has("Origin")||request.headers.has("Sec-Fetch-Site")||
          request.headers.get("Content-Type")!=="application/json")return deny();
      const token=request.headers.get("X-HDMS-Owner-Assertion")??"";
      if(token.length>2500)return deny();
      const split=token.split(".");
      if(split.length!==3||split[0]!==head||!/^[a-zA-Z0-9_-]{86}$/.test(split[2]))return deny();
      const claim=JSON.parse(fromBytes(bytes(split[1])));
      const clock=now();
      if(!exact(claim,fields)||claim.iss!==issuer||claim.origin!==siteOrigin||claim.aud!==audience||claim.path!==path||
         claim.actor!==actor||claim.action!==action||!isUuid(claim.operationId)||!isUuid(claim.nonce)||
         !opaque.test(claim.bodyHash)||!Number.isSafeInteger(clock)||!Number.isSafeInteger(claim.iat)||
         !Number.isSafeInteger(claim.exp)||claim.iat>clock+1||claim.exp<=clock||claim.exp<=claim.iat||claim.exp-claim.iat>20||
         !await crypto.subtle.verify("Ed25519",publicKey,bytes(split[2]),utf8(split[0]+"."+split[1])))return deny();
      const raw=await boundedBody(request);
      if(b64(await digest(raw))!==claim.bodyHash)return deny();
      const intent=JSON.parse(fromBytes(raw));
      if(!exact(intent,["action","operationId","approvalId","coordinateVersion"])||intent.action!==action||
         intent.operationId!==claim.operationId||!isUuid(intent.approvalId)||!hex.test(intent.coordinateVersion))return deny();
      const route=await getVerifiedRoute();
      if(!route||route.version!==intent.coordinateVersion||!point(route.a)||!point(route.b))return deny();
      if(claim.exp<=now())return deny();
      // Validate server configuration after signed intent, before spending an approval.
      // Capture the credential once to keep the preflight and provider call consistent.
      const credential=getServerCredential();
      if(!isLongdoStaffCredential(credential))return no();
      if(claim.exp<=now()||!await consumeApproval({issuer,audience,actor,approvalId:intent.approvalId,
        operationId:claim.operationId,nonce:claim.nonce,coordinateVersion:route.version,expiresAt:claim.exp})||claim.exp<=now())return deny();
      const provider=createLongdoStaffRouteContract({enabled:"1",entitlementConfirmed:true,display:"authorized-longdo",
        verifyOwner:async()=>({ok:true}),getServerCredential:()=>credential,fetchProvider});
      // This fresh request is constructed by the verified server only. No request coordinate, header, or path passes upstream.
      return await provider(new Request("https://owner-routing.internal/approved",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({a:route.a,b:route.b,direction:"ab"})}));
    } catch { return no(); }
  };
}
