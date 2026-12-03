// No default/shared database login, project service key, or public browser route.
import postgres from "npm:postgres@3.4.7";
import { createFirstLongdoEdgeBridge, verifyFirstRouteConfiguration } from "./handler.mjs";

type Claim={issuer:string;audience:string;actor:string;approvalId:string;operationId:string;nonce:string;coordinateVersion:string;expiresAt:number};
const env=(k:string)=>Deno.env.get(k);
const fail=()=>Response.json({error:"longdo_preview_unavailable"},{status:503,headers:{"Cache-Control":"private, no-store"}});
async function bootstrap() {
  if(env("HDMS_OWNER_LONGDO_FIRST_ENABLED")!=="1")return fail;
  const database=new URL(env("HDMS_OWNER_LONGDO_GATE_DATABASE_URL")??"");
  if(database.protocol!=="postgresql:"||!database.hostname.endsWith(".pooler.supabase.com")||database.port!=="6543"||
     !/^hdms_longdo_gate_login\.[a-z0-9]+$/.test(decodeURIComponent(database.username))||
     !database.password||database.search||!database.pathname||database.pathname==="/")return fail;
  const raw=env("HDMS_OWNER_LONGDO_SIGNER_PUBLIC_KEY")??"";
  if(!/^[A-Za-z0-9_-]{43}$/.test(raw))return fail;
  const bytes=Uint8Array.from(atob(raw.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
  const publicKey=await crypto.subtle.importKey("raw",bytes,{name:"Ed25519"},false,["verify"]);
  const configured=await verifyFirstRouteConfiguration(env("HDMS_OWNER_LONGDO_VERIFIED_PINS")??"");
  if(!configured)return fail;
  const sql=postgres(database.toString(),{max:1,prepare:false,ssl:{rejectUnauthorized:true},connect_timeout:5,idle_timeout:5});
  return createFirstLongdoEdgeBridge({
    enabled:true, entitlementConfirmed:env("HDMS_OWNER_LONGDO_ENTITLEMENT_OK")==="1",
    imageryConfirmed:env("HDMS_OWNER_LONGDO_IMAGERY_OK")==="1",
    pinsConfirmed:env("HDMS_OWNER_LONGDO_PINS_VERIFIED")==="1",
    siteOrigin:env("HDMS_OWNER_LONGDO_SITE_ORIGIN"),issuer:env("HDMS_OWNER_LONGDO_ISSUER"),
    actor:env("HDMS_OWNER_LONGDO_ACTOR"),publicKey,getVerifiedRoute:async()=>configured,
    consumeApproval:async(c:Claim)=>{
      const [row]=await sql`select hdms_longdo_gate.consume_first_route_approval(
        ${c.issuer}::text,${c.audience}::text,${c.actor}::text,${c.approvalId}::uuid,${c.operationId}::uuid,
        ${c.nonce}::uuid,${c.coordinateVersion}::text,${c.expiresAt}::bigint) as accepted`;
      return row?.accepted===true;
    },
    getServerCredential:()=>env("HDMS_LONGDO_FIRST_ROUTE_KEY"),fetchProvider:undefined,
  });
}

let handler:ReturnType<typeof bootstrap>|undefined;
Deno.serve(async request=>{
  try {return (await (handler??=bootstrap()))(request);}
  catch {return fail();}
});
