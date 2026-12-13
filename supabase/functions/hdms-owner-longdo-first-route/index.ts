// Service-only narrow RPC variant; no direct Postgres login or browser route.
import { createDedicatedLongdoApprovalConsumer } from "./approval-consumer.mjs";
import { createFirstLongdoEdgeBridge, verifyFirstRouteConfiguration } from "./handler.mjs";

const env=(k:string)=>Deno.env.get(k);
const fail=()=>Response.json({error:"longdo_preview_unavailable"},{status:503,headers:{"Cache-Control":"private, no-store"}});
async function bootstrap() {
  if(env("HDMS_OWNER_LONGDO_FIRST_ENABLED")!=="1")return fail;
  const raw=env("HDMS_OWNER_LONGDO_SIGNER_PUBLIC_KEY")??"";
  if(!/^[A-Za-z0-9_-]{43}$/.test(raw))return fail;
  const bytes=Uint8Array.from(atob(raw.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
  const publicKey=await crypto.subtle.importKey("raw",bytes,{name:"Ed25519"},false,["verify"]);
  const configured=await verifyFirstRouteConfiguration(env("HDMS_OWNER_LONGDO_VERIFIED_PINS")??"");
  if(!configured)return fail;
  return createFirstLongdoEdgeBridge({
    enabled:true, entitlementConfirmed:env("HDMS_OWNER_LONGDO_ENTITLEMENT_OK")==="1",
    imageryConfirmed:env("HDMS_OWNER_LONGDO_IMAGERY_OK")==="1",
    pinsConfirmed:env("HDMS_OWNER_LONGDO_PINS_VERIFIED")==="1",
    siteOrigin:env("HDMS_OWNER_LONGDO_SITE_ORIGIN"),issuer:env("HDMS_OWNER_LONGDO_ISSUER"),
    actor:env("HDMS_OWNER_LONGDO_ACTOR"),publicKey,getVerifiedRoute:async()=>configured,
    consumeApproval:createDedicatedLongdoApprovalConsumer({
      getSupabaseOrigin:()=>env("SUPABASE_URL"),getBuiltInServiceKey:()=>env("SUPABASE_SERVICE_ROLE_KEY"),
    }),
    getServerCredential:()=>env("HDMS_LONGDO_FIRST_ROUTE_KEY"),fetchProvider:undefined,
  });
}

let handler:ReturnType<typeof bootstrap>|undefined;
Deno.serve(async request=>{
  try {return (await (handler??=bootstrap()))(request);}
  catch {return fail();}
});
