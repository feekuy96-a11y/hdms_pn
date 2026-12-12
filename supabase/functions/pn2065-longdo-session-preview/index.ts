// Option B. Enable only after matching verified existing owner UID and exact live approval.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { createPn2065SessionPreview } from "../_shared/pn2065-session-preview.mjs";

const env = (name: string) => Deno.env.get(name);
const url = env("SUPABASE_URL");
const service = env("SUPABASE_SERVICE_ROLE_KEY");
const db = url && service ? createClient(url, service, {auth:{persistSession:false,autoRefreshToken:false}}) : null;
const handler = createPn2065SessionPreview({
  enabled: !!db && env("HDMS_PN2065_SESSION_PREVIEW_ENABLED") === "1",
  entitlementConfirmed: env("HDMS_PN2065_LONGDO_ENTITLEMENT_OK") === "1",
  displayApproved: env("HDMS_PN2065_LONGDO_IMAGERY_OK") === "1",
  siteOrigin: env("HDMS_PN2065_SESSION_SITE_ORIGIN"),
  ownerId: env("HDMS_PN2065_SESSION_OWNER_UID"),
  operationId: env("HDMS_PN2065_SESSION_OPERATION_ID"),
  verifySession: async (jwt: string) => {
    const result = await db?.auth.getUser(jwt);
    return result?.error ? null : result?.data.user ?? null;
  },
  rpc: async (name: string, args: Record<string, unknown>) => await db!.rpc(name, args),
  getServerCredential: () => env("HDMS_LONGDO_FIRST_ROUTE_KEY"),
});
Deno.serve(handler);
