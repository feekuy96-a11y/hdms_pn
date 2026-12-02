// Restrict the exact shipped Edge entrypoint to IPv4 loopback in this one QA job.
const serve = Deno.serve;
Deno.serve = ((handler: Deno.ServeHandler) =>
  serve({ hostname: "127.0.0.1", port: 54389 }, handler)) as typeof Deno.serve;
await import("../supabase/functions/hdms-split-detour-drafts/index.ts");
