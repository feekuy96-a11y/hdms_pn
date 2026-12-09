import { receiveRoadnetLedger } from "./roadnet-ledger-http.mjs";

const runtime = "hdms_roadnet_ingest_runtime";
const unavailable = () => Response.json({ status: "unavailable" }, {
  status: 503, headers: { "cache-control": "no-store" },
});

// Isolated candidate: not mounted as an Edge Function. The connection factory
// is a trusted server dependency, never selected by an incoming request.
export function createRoadnetEdgeCandidate({ enabled, origin, projectRef, dsn, postgres } = {}) {
  let db;
  if (enabled === "1" && /^[a-z]{20}$/.test(projectRef ?? "")) {
    try {
      const url = new URL(dsn);
      if (new URL(origin).origin === origin && origin.startsWith("https://")
        && url.protocol === "postgresql:" && url.hostname === `db.${projectRef}.supabase.co`
        && (url.port === "" || url.port === "5432") && url.pathname === "/postgres"
        && !url.search && !url.hash && url.username === runtime && url.password) {
        db = postgres({
          host: url.hostname, port: 5432, database: "postgres", user: runtime,
          password: decodeURIComponent(url.password),
          ssl: { rejectUnauthorized: true }, prepare: false, max: 2,
          connect_timeout: 5, idle_timeout: 15, fetch_types: false,
        });
      }
    } catch { /* A missing or invalid private binding leaves the receiver off. */ }
  }
  if (!db) return unavailable;

  const transaction = (mode, run) => db.begin(mode, async tx => {
    await tx`set local statement_timeout = '4000ms'`;
    await tx`set local lock_timeout = '1500ms'`;
    const [identity] = await tx`
      select current_user::text as role, session_user::text as login,
             not (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication)
             and not exists (select 1 from pg_catalog.pg_auth_members m where m.member = r.oid)
             as restricted
      from pg_catalog.pg_roles r where r.rolname = current_user
    `;
    if (identity?.role !== runtime || identity.login !== runtime || identity.restricted !== true) {
      throw Error("roadnet_runtime_unavailable");
    }
    return run(tx);
  });
  const dependencies = {
    open: ({ inviteHash, pieceId, kind }) => transaction("read only", async tx => {
      const [row] = await tx`select hdms_roadnet.open_ledger(${inviteHash}::text, ${pieceId}::uuid, ${kind}::text) as result`;
      return row?.result ?? null;
    }),
    review: ({ inviteHash, pieceId, kind, operationId }) => transaction("read write", async tx => {
      const [row] = await tx`select hdms_roadnet.review_ledger(${inviteHash}::text, ${pieceId}::uuid, ${kind}::text, ${operationId}::uuid) as result`;
      return row?.result ?? null;
    }),
    confirm: ({ inviteHash, pieceId, kind, operationId, revision }) => transaction("read write", async tx => {
      const [row] = await tx`select hdms_roadnet.confirm_ledger(${inviteHash}::text, ${pieceId}::uuid, ${kind}::text, ${operationId}::uuid, ${revision}::integer) as result`;
      return row?.result ?? null;
    }),
    authorize: ({ inviteHash, pieceId, kind }) => transaction("read only", async tx => {
      const [row] = await tx`select hdms_roadnet.preflight_account(
        ${inviteHash}::text, ${pieceId}::uuid, ${kind}::text) as result`;
      return row?.result ?? null;
    }),
    stage: ({ inviteHash, pieceId, kind, operationId, fileSha256, rows }) => transaction("read write", async tx => {
      const [row] = await tx`select hdms_roadnet.stage_account(
        ${inviteHash}::text, ${pieceId}::uuid, ${kind}::text, ${operationId}::uuid, ${fileSha256}::text,
        ${JSON.stringify(rows)}::jsonb) as result`;
      return row?.result ?? null;
    }),
  };

  return async request => {
    if (request.headers.get("origin") !== origin) {
      return Response.json({ status: "denied" }, { status: 403, headers: { "cache-control": "no-store" } });
    }
    const cors = {
      "access-control-allow-origin": origin, vary: "Origin", "cache-control": "no-store",
    };
    if (request.method === "OPTIONS") {
      return request.headers.get("access-control-request-method") === "POST"
        ? new Response(null, { status: 204, headers: {
          ...cors, "access-control-allow-methods": "POST",
          "access-control-allow-headers": "apikey,authorization,content-type,x-roadnet-piece,x-roadnet-kind,x-roadnet-operation,x-roadnet-action,x-roadnet-revision",
        } })
        : new Response(null, { status: 405, headers: cors });
    }
    const response = await receiveRoadnetLedger(request, dependencies);
    for (const [key, value] of Object.entries(cors)) response.headers.set(key, value);
    return response;
  };
}
