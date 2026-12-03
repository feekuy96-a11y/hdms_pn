// Requires its own explicitly approved role/connection; never use default SUPABASE_DB_URL or service_role.
import postgres from "npm:postgres@3.4.7";
import { createOwnerSessionGateway } from "./handler.mjs";

type RpcArgs = { p_op:string; p_key:string; p_exp:number|null; p_sealed:string|null };

function bootstrap() {
  const url = new URL(Deno.env.get("HDMS_OWNER_GATEWAY_DATABASE_URL") ?? "");
  if (url.protocol !== "postgresql:" || !url.hostname.endsWith(".pooler.supabase.com") ||
      url.port !== "6543" || !/^hdms_owner_gateway_login\.[a-z0-9]+$/.test(decodeURIComponent(url.username)) ||
      !url.password || url.search || !url.pathname || url.pathname === "/")
    throw new Error("owner_gateway_unavailable");
  const raw = Deno.env.get("HDMS_OWNER_STORE_ASSERTION_KEY") ?? "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(raw)) throw new Error("owner_gateway_unavailable");
  const assertionKey = Uint8Array.from(atob(raw.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
  const sql = postgres(url.toString(), { max:1, prepare:false, ssl:{ rejectUnauthorized:true },
    connect_timeout:5, idle_timeout:5 });
  return createOwnerSessionGateway({ expectedIssuer:Deno.env.get("HDMS_OWNER_STORE_ISSUER"),
    expectedAudience:Deno.env.get("HDMS_OWNER_STORE_AUDIENCE"), assertionKey,
    rpc: async ({p_op,p_key,p_exp,p_sealed}:RpcArgs) => {
      const [row] = await sql`select hdms_owner_gateway.hdms_owner_session_store(${p_op}::text,${p_key}::text,
        ${p_exp}::bigint,${p_sealed}::text) as result`;
      return row?.result;
    } });
}

let handle;
Deno.serve(request => {
  try { return (handle ??= bootstrap())(request); }
  catch { return Response.json({error:"owner_gateway_unavailable"},{status:503,headers:{"Cache-Control":"private, no-store"}}); }
});
