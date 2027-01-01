import { createHandler } from "./handler.mjs";
import { createInviteMediaHandler } from "./invite-media.mjs";
import { cleanEndpointJpeg } from "../_shared/endpoint-jpeg.ts";

const url = Deno.env.get("SUPABASE_URL");
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const origin = url && service ? Deno.env.get("HDMS_CLOSURE_TEST_ORIGIN") : undefined;
const rpc = (name: string, args: object) =>
  fetch(new URL("/rest/v1/rpc/" + name, url), {
    method: "POST",
    headers: { apikey: service!, Authorization: `Bearer ${service}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(6000),
  });
const geometry = createHandler(origin, (args: object) => rpc("hdms_split_test_workspace_v1", args));
const photo = createInviteMediaHandler({origin, enabled:Deno.env.get("HDMS_SPLIT_TEST_INVITE_MEDIA_ENABLED")==="1",
  rpc:(args: object) => rpc("hdms_split_test_media_v2",args),clean:cleanEndpointJpeg});
Deno.serve(request => new URL(request.url).search === "?media=1" ? photo(request) : geometry(request));
