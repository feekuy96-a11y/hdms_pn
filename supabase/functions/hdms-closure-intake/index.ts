import { createClient } from "npm:@supabase/supabase-js@2.89.0";
import { MAX_INTAKE_BYTES, readClosureIntake } from "./contract.ts";

Deno.serve(async (request) => {
  const allowed = Deno.env.get("HDMS_CLOSURE_INTAKE_ORIGIN");
  if (Deno.env.get("HDMS_CLOSURE_INTAKE_ENABLED") !== "1" || !allowed)
    return new Response(null, { status: 503 });
  const origin = request.headers.get("origin");
  if (origin !== allowed) return new Response(null, { status: 403 });
  const headers = { "Access-Control-Allow-Origin": allowed, "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Cache-Control": "no-store", "Vary": "Origin" };
  const empty = (status: number) => new Response(null, { status, headers });
  if (request.method === "OPTIONS") return empty(204);
  if (request.method !== "POST") return empty(405);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return empty(415);
  if (Number(request.headers.get("content-length")) > MAX_INTAKE_BYTES) return empty(413);
  const reader = request.body?.getReader();
  if (!reader) return empty(400);
  let size = 0, json = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_INTAKE_BYTES) {
        void reader.cancel().catch(() => {});
        return empty(413);
      }
      json += decoder.decode(value, { stream: true });
    }
    json += decoder.decode();
  } catch { return empty(400); }
  let input: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty(400);
    input = parsed as Record<string, unknown>;
  } catch { return empty(400); }
  const { operation, capability, revision } = input;
  const hasReport = operation === "create" || operation === "update";
  if ((operation !== "create" && operation !== "update" && operation !== "delete" && operation !== "restore") ||
      typeof capability !== "string" || !/^[a-f0-9]{64}$/.test(capability) ||
      typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 || revision > 1000 ||
      (operation === "create" ? revision !== 0 : revision === 0) ||
      Object.keys(input).length !== (hasReport ? 4 : 3)) return empty(400);
  const report = hasReport ? readClosureIntake(input.report) : null;
  if (hasReport && !report) return empty(400);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(capability));
  const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return empty(503);
  try {
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await db.rpc("hdms_submit_closure_intake_v1", {
      p_operation: operation, p_capability_hash: hex, p_revision: revision, p_report: report,
    });
    if (error) return empty(error.code === "PT429" ? 429 : error.code === "PT409" ? 409 : 503);
    return empty(204);
  } catch { return empty(503); }
});
