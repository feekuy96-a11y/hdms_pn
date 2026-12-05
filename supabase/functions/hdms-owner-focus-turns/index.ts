import { createClient } from "npm:@supabase/supabase-js@2.89.0";
import { createDirectFocusEdge } from "../_shared/direct-focus-edge.mjs";
import { createFocusConnection } from "../_shared/hosted-focus-connection.ts";
import { readHostedEligibilityWitness } from "../_shared/hosted-focus-witness.mjs";

const enabled = Deno.env.get("HDMS_FOCUS_OWNER_ENABLED") === "1";
const endpoint = Deno.env.get("SUPABASE_URL");
const publishable = Deno.env.get("HDMS_FOCUS_AUTH_PUBLISHABLE_KEY");
const auth = enabled && endpoint && publishable
  ? createClient(endpoint, publishable, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }).auth
  : undefined;
const db = enabled && auth ? createFocusConnection("hdms_focus_runtime", "HDMS_FOCUS_WRITER_DATABASE_URL") : undefined;
const { owner } = createDirectFocusEdge({
  ownerEnabled: enabled, ownerOrigin: Deno.env.get("HDMS_FOCUS_WEB_ORIGIN"), auth, db, readEligibilityWitness: readHostedEligibilityWitness,
});
Deno.serve(owner);
