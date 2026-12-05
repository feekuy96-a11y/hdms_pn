import { createHandler } from "./handler.mjs";

const url = Deno.env.get("SUPABASE_URL");
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const origin = Deno.env.get("HDMS_CLOSURE_TEST_ORIGIN");
Deno.serve(createHandler(url && service ? origin : undefined, (args: object) =>
  fetch(new URL("/rest/v1/rpc/hdms_split_test_workspace_v1", url), {
    method: "POST",
    headers: { apikey: service!, Authorization: `Bearer ${service}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(6000),
  })));
