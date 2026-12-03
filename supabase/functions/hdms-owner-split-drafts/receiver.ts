import {createOwnerProofEdgeGuard} from "../_shared/hdms-private-owner-proof.mjs";
import {executeVerifiedDraftRequest, trustedPath, type Backend} from "../hdms-split-detour-drafts/handler.ts";
import {PHOTO_LIMIT} from "../hdms-split-detour-drafts/route-fields.ts";

export const splitPath="/functions/v1/hdms-owner-split-drafts";
export const splitMediaPath="/functions/v1/hdms-owner-split-media";
export const splitMediaAudience="hdms-owner-split-media";
export const splitIssuer="hdms-owner-private-site";
export const splitAudience="hdms-owner-split-drafts";
export const actorRpc="doh_staff_actor_split_detour_draft";
const mediaTypes=new Set(["image/png","image/jpeg","image/webp"]);
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const issue=(status:number,error:string)=>Response.json({error},{status,headers});
type Scope={actor:string;action:string;operationId:string;rawBody:string};
type Slot="start"|"end"; type Direction="ab"|"ba";
type BackendPorts=Backend["photos"] & {download(path:string):Promise<Blob|null>};
type Options={enabled?:boolean;profile?:"drafts"|"media";edgeOrigin:string;siteOrigin:string;publicKey:CryptoKey;expectedActor:string;
  consumeNonce:(arg:{issuer:string;nonce:string;expiresAt:number})=>Promise<boolean>;
  serverRpc:(name:string,args:Record<string,unknown>)=>Promise<{data?:unknown;error?:unknown}>;
  createStorage:()=>BackendPorts;now?:()=>number};

function hexActor(value:string):string {
  if(!/^[A-Za-z0-9_-]{43}$/u.test(value)) throw new Error("invalid proof actor");
  const bytes=atob(value.replaceAll("-","+").replaceAll("_","/")+"=");
  const canonical=btoa(bytes).replaceAll("+","-").replaceAll("/","_").replace(/=+$/u,"");
  if(bytes.length!==32 || canonical!==value) throw new Error("noncanonical proof actor");
  return Array.from(bytes,c=>c.charCodeAt(0).toString(16).padStart(2,"0")).join("");
}

export function createProtectedSplitReceiver(options:Options) {
  const {edgeOrigin,serverRpc,createStorage,expectedActor,profile="drafts"}=options;
  // Exact public ingress, not an untrusted forwarded host.
  let edgeReady=false;
  try {edgeReady=new URL(edgeOrigin).protocol==="https:" && new URL(edgeOrigin).origin===edgeOrigin && !!hexActor(expectedActor);} catch {}
  async function invoke(proved:Scope) {
    // Receives the guard's own verified actor, never a body-supplied identity.
    const actorHash=hexActor(proved.actor);
    const body=JSON.parse(proved.rawBody);
    if(body.action!==proved.action || (body.operationId??"-")!==proved.operationId)
      return issue(403,"owner_operation_denied");
    const rpc=async(args:Record<string,unknown>)=>{
      const result=await serverRpc(actorRpc,{...args,p_actor_hash:actorHash});
      if(!result || result.error) throw new Error("private_actor_rpc_unavailable");
      return result.data;
    };
    if(profile==="drafts" && Object.hasOwn(body,"media")) return issue(400,"invalid");
    if(profile==="media"){
      if(proved.action!=="readDraft" || Object.keys(body).length!==3 ||
        !Object.hasOwn(body,"detourId") || typeof body.detourId!=="string" ||
        !/^D2-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(body.detourId))
        return issue(400,"invalid");
      const media=body.media;
      if(!media||typeof media!=="object"||Array.isArray(media)||Object.keys(media).length!==3 ||
        !["ab","ba"].includes(media.direction)||!["start","end"].includes(media.slot)||
        !Number.isSafeInteger(media.revision)||media.revision<1) return issue(400,"invalid");
      const row=await rpc({p_action:"readDraft",p_id:body.detourId}) as
        {detourId?:string;revision?:number;shared?:{status?:string};details?:Partial<Record<Direction,Partial<Record<Slot,{photoPath?:string}>>>>};
      if(row?.detourId!==body.detourId||row?.shared?.status!=="DRAFT"||row.revision!==media.revision) return issue(404,"not_found");
      const dir=media.direction as Direction,slot=media.slot as Slot;
      const key=row.details?.[dir]?.[slot]?.photoPath;
      if(typeof key!=="string"||!trustedPath(key,body.detourId,dir,slot)) return issue(404,"not_found");
      const object=await createStorage().download(key);
      if(!object||object.size===0||object.size>PHOTO_LIMIT||!mediaTypes.has(object.type)) return issue(404,"not_found");
      return new Response(object,{status:200,headers:{...headers,"Content-Type":object.type}});
    }
    // No browser or old machine-code route is used here. The exact private
    // parser, Storage staging and replay semantics are shared with old QA.
    return await executeVerifiedDraftRequest(proved.rawBody,()=>({rpc,photos:createStorage()}));
  }
  const guard=createOwnerProofEdgeGuard({enabled:edgeReady && options.enabled===true,
    siteOrigin:options.siteOrigin,issuer:splitIssuer,
    audience:profile==="media"?splitMediaAudience:splitAudience,path:profile==="media"?splitMediaPath:splitPath,
    expectedActor,publicKey:options.publicKey,consumeNonce:options.consumeNonce,invoke,now:options.now});
  return (request:Request)=>{
    if(new URL(request.url).origin!==edgeOrigin) return Promise.resolve(issue(403,"owner_operation_denied"));
    return guard(request);
  };
}
