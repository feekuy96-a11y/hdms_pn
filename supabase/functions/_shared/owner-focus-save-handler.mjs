// Unmounted Focus-specific owner ingress. No shared hdms-api/config/auth changes.
import { saveVerifiedFocusTurn } from "./save-verified-focus-turn.mjs";
import { prepareOwnerFocusSave } from "./prepare-owner-focus-save.mjs";

function exactOrigin(value) {
  try { return new URL(value).protocol==="https:" && new URL(value).origin===value; }
  catch { return false; }
}

async function boundedJson(request) {
  const stream=request.body?.getReader();
  if (!stream) return null;
  const chunks=[];
  let length=0;
  try {
    while (true) {
      const {done,value}=await stream.read();
      if (done) break;
      length+=value.byteLength;
      if (length>8192) { await stream.cancel(); return null; }
      chunks.push(value);
    }
  } finally { stream.releaseLock(); }
  const bytes=new Uint8Array(length);
  let offset=0;
  for(const item of chunks){bytes.set(item,offset);offset+=item.byteLength;}
  try { return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)); }
  catch { return null; }
}

/**
 * auth is the existing Supabase Auth verification adapter (getUser), never the
 * browser token decoder; store must prove owner association and commit both CAS
 * writes atomically in the same checked witnessed transaction.
 */
export function createOwnerFocusSaveHandler({enabled,ownerOrigin,auth,store,prepare=prepareOwnerFocusSave,save=saveVerifiedFocusTurn}) {
  return async request=>{
    const origin=request.headers.get("Origin");
    const cors=exactOrigin(ownerOrigin)&&origin===ownerOrigin;
    const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
      ...(cors ? {"Access-Control-Allow-Origin":ownerOrigin,Vary:"Origin"} : {})};
    const reply=(status,code)=>Response.json(status,{status:code,headers});
    const no=(reason,code)=>reply({status:reason},code);
    if (enabled!==true || typeof auth?.getUser!=="function" || typeof store?.transaction!=="function")
      return no("unavailable",503);
    if (!cors) return no("denied",403);
    if (request.method==="OPTIONS") return new Response(null,{status:204,headers:{...headers,
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,content-type"}});
    if (request.method!=="POST") return no("denied",405);
    if (request.headers.get("Content-Type")?.split(";",1)[0].trim().toLowerCase()!=="application/json")
      return no("invalid",415);
    const token=/^Bearer ([^\s]{1,4096})$/i.exec(request.headers.get("Authorization")??"")?.[1];
    if (!token) return no("denied",401);

    let user;
    try {
      const {data,error}=await auth.getUser(token);
      if (error || !data?.user) return no("denied",401);
      user=data.user;
    } catch { return no("unavailable",503); }
    if (typeof user.id!=="string" || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(user.id) ||
        user.is_anonymous===true || user.app_metadata?.hdms_focus_operator!==true) return no("denied",403);
    const body=await boundedJson(request).catch(()=>null);
    if (!body || typeof body!=="object" || Object.keys(body).length!==2) return no("invalid",400);
    const owner={userId:user.id}; // Bearer/metadata never enter the transactional command.
    const result=body.action==="SAVE" && Object.hasOwn(body,"command")
      ? await save({enabled:true,owner,command:body.command,store})
      : body.action==="PREVIEW" && Object.hasOwn(body,"scope")
        ? await prepare({owner,scope:body.scope,store})
        : {status:"invalid"};
    return reply(result,({ready:200,published:200,saved:200,conflict:409,denied:403,invalid:422,unavailable:503,reopen:409})[result.status]??503);
  };
}
