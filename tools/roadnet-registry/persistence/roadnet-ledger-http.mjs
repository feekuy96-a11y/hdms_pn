import { receiveRoadnetCsv } from "./stage-roadnet-csv-http.mjs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const invite = /^rni1_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const statuses = { review: 200, saved: 200, open: 200, invalid: 400, denied: 403, stale: 409, ambiguous: 422, limit: 422, review_required: 422 };
const permitted = {
  open: new Set(["open","denied"]),
  review: new Set(["review","denied","ambiguous"]),
  confirm: new Set(["saved","denied","stale","ambiguous","limit","review_required"]),
};
const reply = (status, http, payload = { status }) =>
  Response.json(payload, { status: http, headers: { "cache-control": "no-store" } });

export async function receiveRoadnetLedger(request, dependencies) {
  const action = request.headers.get("x-roadnet-action");
  if (action === null) return receiveRoadnetCsv(request, dependencies);
  if (request.method !== "POST") return reply("invalid",405);
  if (!Object.hasOwn(permitted,action) || request.body !== null) return reply("invalid",400);
  const bearer = (request.headers.get("authorization") ?? "").match(/^Bearer ([^\s]+)$/)?.[1];
  const pieceId = request.headers.get("x-roadnet-piece");
  const kind = request.headers.get("x-roadnet-kind");
  if (!invite.test(bearer ?? "") || !uuid.test(pieceId ?? "") || !["row","pavement"].includes(kind)) return reply("denied",403);
  const operationId = request.headers.get("x-roadnet-operation");
  if (action !== "open" && !uuid.test(operationId ?? "")) return reply("invalid",400);
  const raw = request.headers.get("x-roadnet-revision");
  if (action === "confirm" && (!/^(0|[1-9][0-9]{0,9})$/.test(raw ?? "") || Number(raw) > 2147483647)) return reply("invalid",400);
  try {
    const hashBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bearer)));
    const inviteHash = Array.from(hashBytes,x=>x.toString(16).padStart(2,"0")).join("");
    const result = await dependencies[action]({inviteHash,pieceId,kind,operationId,revision:Number(raw)});
    if (!permitted[action].has(result?.status)) return reply("unavailable",503);
    return reply(result.status,statuses[result.status],result);
  } catch { return reply("unavailable",503); }
}
