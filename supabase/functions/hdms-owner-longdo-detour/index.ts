import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { createPn2065SignedPreview } from "../_shared/pn2065-signed-preview.mjs";

const env = (name: string) => Deno.env.get(name);
const inactive = () => Response.json({ error: "preview_unavailable" }, {
  status: 503, headers: { "Cache-Control": "private, no-store" },
});
async function initialize() {
  if (env("HDMS_PN2065_OWNER_PREVIEW_ENABLED") !== "1" ||
      env("HDMS_PN2065_LONGDO_ENTITLEMENT_OK") !== "1" ||
      env("HDMS_PN2065_LONGDO_IMAGERY_OK") !== "1") return inactive;
  const endpoint = env("SUPABASE_URL"), service = env("SUPABASE_SERVICE_ROLE_KEY");
  const key = env("HDMS_PN2065_OWNER_SIGNER_PUBLIC_KEY") ?? "";
  if (!endpoint || !service || !/^[A-Za-z0-9_-]{43}$/.test(key)) return inactive;
  const publicKey = await crypto.subtle.importKey(
    "raw", Uint8Array.from(atob(key.replaceAll("-", "+").replaceAll("_", "/")), c=>c.charCodeAt(0)),
    "Ed25519", false, ["verify"],
  );
  const db = createClient(endpoint, service, { auth: { persistSession: false, autoRefreshToken: false } });
  return createPn2065SignedPreview({
    enabled: "1", entitlementConfirmed: true, display: "authorized-longdo",
    issuer: env("HDMS_PN2065_OWNER_ISSUER"), siteOrigin: env("HDMS_PN2065_OWNER_SITE_ORIGIN"),
    expectedActor: env("HDMS_PN2065_OWNER_ACTOR"), publicKey,
    rpc: (name: string, args: Record<string, unknown>) => db.rpc(name, args),
    getServerCredential: () => env("HDMS_LONGDO_FIRST_ROUTE_KEY"),
  });
}
let handler: ReturnType<typeof initialize> | undefined;
Deno.serve(async request => {
  try {
    return await (await (handler ??= initialize()))(request);
  } catch {
    return inactive();
  }
});
