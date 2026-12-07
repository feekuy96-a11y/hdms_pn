import { createClient } from "npm:@supabase/supabase-js@2.89.0";
import { createPrivateFocusEdge } from "../_shared/private-focus-edge.mjs";
import { createFocusConnection } from "../_shared/hosted-focus-connection.ts";

const enabled = Deno.env.get("HDMS_FOCUS_PRIVATE_OWNER_ENABLED") === "1";
const endpoint = Deno.env.get("SUPABASE_URL");
const publishable = Deno.env.get("HDMS_FOCUS_AUTH_PUBLISHABLE_KEY");
const auth = enabled && endpoint && publishable
  ? createClient(endpoint, publishable, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }).auth
  : undefined;
const db = auth ? createFocusConnection("hdms_focus_private_runtime", "HDMS_FOCUS_PRIVATE_WRITER_DATABASE_URL") : undefined;
Deno.serve(createPrivateFocusEdge({ enabled, ownerOrigin: Deno.env.get("HDMS_FOCUS_WEB_ORIGIN"), auth, db }));
