import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { BUCKET, makeDraftHandler } from "./handler.ts";

Deno.serve(makeDraftHandler(Deno.env.get("HDMS_SPLIT_DETOUR_DRAFTS_MACHINE_CODE"),() => {
  const base = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !service) throw new Error("missing_configuration");
  const db = createClient(base,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const bucket = db.storage.from(BUCKET);
  return {
    async turnRpc(args) {
      const {data,error} = await db.rpc("doh_staff_split_confirmed_turn_write",args);
      if (error) throw new Error("private_turn_rpc_failure");
      return data;
    },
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
}, Deno.env.get("HDMS_ENABLE_PRIVATE_CONFIRMED_TURNS") === "1"));
