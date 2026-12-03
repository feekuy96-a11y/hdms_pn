import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { makeOwnerGuard } from "../_shared/verified-owner.mts";
import { BUCKET, makeDraftHandler } from "./handler.ts";

const ownerEnabled = Deno.env.get("HDMS_SPLIT_DETOUR_OWNER_ENABLED");
const verifyOwner = makeOwnerGuard({
  enabled: ownerEnabled,
  ownerUid: Deno.env.get("HDMS_SPLIT_DETOUR_OWNER_UID"),
}, async token => {
  // Project Auth validates the bearer token; never decode caller claims for authorization.
  const project = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!project || !anon) throw new Error("missing_auth_configuration");
  const verifier = createClient(project, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  return verifier.auth.getUser(token);
});

Deno.serve(makeDraftHandler(Deno.env.get("HDMS_SPLIT_DETOUR_DRAFTS_MACHINE_CODE"),() => {
  const base = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !service) throw new Error("missing_configuration");
  const db = createClient(base,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const bucket = db.storage.from(BUCKET);
  return {
    async rpc(args) {
      const {data,error} = await db.rpc("doh_staff_split_detour_draft",args);
      if (error) throw new Error("private_rpc_failure");
      return data;
    },
    photos: {
      async upload(path,bytes,mimeType) {
        const {error} = await bucket.upload(path,Uint8Array.from(bytes),{contentType:mimeType,upsert:false});
        if (error) throw new Error("private_upload_failure");
      },
      async sign(path,seconds) {
        const {data,error} = await bucket.createSignedUrl(path,seconds);
        if (error || !data?.signedUrl) throw new Error("private_sign_failure");
        if (new URL(data.signedUrl).origin !== new URL(base).origin) throw new Error("unexpected_signed_origin");
        return data.signedUrl;
      },
      async remove(paths) {
        const {error} = await bucket.remove(paths);
        if (error) throw new Error("private_remove_failure");
      },
    },
  };
}, {
  enabled: ownerEnabled,
  origin: Deno.env.get("HDMS_SPLIT_DETOUR_OWNER_BROWSER_ORIGIN"),
  verify: verifyOwner,
}));
