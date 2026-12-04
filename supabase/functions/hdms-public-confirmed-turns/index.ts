import { createDirectFocusEdge } from "../_shared/direct-focus-edge.mjs";
import { createFocusConnection } from "../_shared/hosted-focus-connection.ts";
import { readHostedEligibilityWitness } from "../_shared/hosted-focus-witness.mjs";

const enabled = Deno.env.get("HDMS_FOCUS_PUBLIC_ENABLED") === "1";
const db = enabled ? createFocusConnection("hdms_focus_reader", "HDMS_FOCUS_READER_DATABASE_URL") : undefined;
const { publicRead } = createDirectFocusEdge({
  publicEnabled: enabled, citizenOrigin: Deno.env.get("HDMS_FOCUS_WEB_ORIGIN"), db, readEligibilityWitness: readHostedEligibilityWitness,
});
Deno.serve(publicRead);
