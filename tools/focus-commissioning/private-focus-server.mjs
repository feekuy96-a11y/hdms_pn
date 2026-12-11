// Local-only harness: the test actor is never imported or bundled by the production receiver.
import assert from "node:assert/strict";
import { createPrivateFocusEdge } from "../../supabase/functions/_shared/private-focus-edge.mjs";
import { createFocusConnection } from "../../supabase/functions/_shared/hosted-focus-connection.ts";

const [certPath, keyPath, JSPath] = Deno.args;
const dbPort = Number(Deno.env.get("FOCUS_FIXTURE_PORT"));
assert.ok(Number.isInteger(dbPort) && dbPort > 1024 && dbPort <= 65535);
const port = 41958;
const origin = `https://localhost:${port}`;
const key = "HDMS_FOCUS_PRIVATE_WRITER_DATABASE_URL";
Deno.env.set(key, `postgres://hdms_focus_private_runtime:fixture_writer@localhost:${dbPort}/postgres`);
const auth = {
  async getUser(token) {
    if (token !== "scoped-fixture" && token !== "unscoped-fixture") return {data:null,error:true};
    return {data:{user:{
      id: token === "scoped-fixture" ? "10203040-1213-4234-b999-123456789012" : "10203040-1213-4234-b999-123456789013",
      is_anonymous:false,app_metadata:{hdms_focus_operator:true}
    }},error:null};
  }
};
const endpoint = createPrivateFocusEdge({enabled:true,ownerOrigin:origin,auth,db:createFocusConnection("hdms_focus_private_runtime",key)});
const [cert, serverKey, bundle] = await Promise.all([certPath,keyPath,JSPath].map(path => Deno.readTextFile(path)));
Deno.serve({ hostname:"127.0.0.1",port,cert,key:serverKey }, async request => {
  const path = new URL(request.url).pathname;
  if (path === "/functions/v1/hdms-owner-private-focus") return endpoint(request);
  if (path === "/fixture.js") return new Response(bundle,{headers:{"Content-Type":"application/javascript"}});
  if (path === "/admin") return new Response('<meta charset="utf-8"><div id="focus-fixture"></div><script src="/fixture.js"></script>',
    { headers:{"Content-Type":"text/html"} });
  return new Response(null,{status:404});
});
