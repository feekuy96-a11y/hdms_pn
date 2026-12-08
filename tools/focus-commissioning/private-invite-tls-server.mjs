// Disposable loopback only. The browser uses the real policy handler and adapter.
import assert from "node:assert/strict";
import { createFocusConnection } from "../../supabase/functions/_shared/hosted-focus-connection.ts";
import { createPrivateFocusInviteHandler } from "../../supabase/functions/_shared/private-focus-invite.mjs";
import { createPrivateFocusInvitePostgres } from "../../supabase/functions/_shared/private-focus-invite-postgres.mjs";

const [certPath,keyPath,bundlePath] = Deno.args;
const dbPort = Number(Deno.env.get("FOCUS_FIXTURE_PORT"));
assert.ok(Number.isInteger(dbPort) && dbPort > 1024 && dbPort <= 65535);
const env = "HDMS_FOCUS_INVITE_DATABASE_URL";
Deno.env.set(env, `postgres://hdms_focus_invite_runtime:fixture_invite@localhost:${dbPort}/postgres`);
const db = createFocusConnection("hdms_focus_invite_runtime",env);
const origin = "https://localhost:41959";
const handle = createPrivateFocusInviteHandler({enabled:true,origin,store:createPrivateFocusInvitePostgres({db})});
const [cert,key,bundle] = await Promise.all([certPath,keyPath,bundlePath].map(p=>Deno.readTextFile(p)));
Deno.serve({hostname:"127.0.0.1",port:41959,cert,key},request=>{
  switch(new URL(request.url).pathname){
    case "/functions/v1/hdms-private-focus-invite": return handle(request);
    case "/admin/focus/": return new Response('<meta charset="utf-8"><div id="focus-invite-fixture"></div><script src="/fixture.js"></script>',
      {headers:{"Content-Type":"text/html","Referrer-Policy":"no-referrer"}});
    case "/fixture.js": return new Response(bundle,{headers:{"Content-Type":"application/javascript"}});
    default: return new Response(null,{status:404});
  }
});
