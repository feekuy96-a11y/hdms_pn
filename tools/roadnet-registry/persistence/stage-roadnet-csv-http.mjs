import { stageRoadnetCsv } from "./stage-roadnet-csv.mjs";

const statusCodes = {
  staged: 201, replayed: 200, denied: 403, invalid: 400,
  review_required: 422, conflict: 409, unavailable: 503,
};
const reply = (status, code = statusCodes[status], extra = {}) =>
  Response.json({ status }, { status: code, headers: { "cache-control": "no-store", ...extra } });

async function readBounded(request, max) {
  const length = request.headers.get("content-length");
  if (!request.body || (length !== null && (!/^[0-9]{1,8}$/.test(length) || Number(length) > max))) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    if (total === 0 || (length !== null && Number(length) !== total)) return null;
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const part of chunks) { bytes.set(part, offset); offset += part.byteLength; }
    return bytes;
  } finally {
    reader.releaseLock();
  }
}

// Unmounted HTTP boundary. Only a trusted, separately bound adapter may
// supply the private scope and stage RPCs; this code grants no database access.
export async function receiveRoadnetCsv(request, dependencies) {
  if (!(request instanceof Request)) return reply("invalid");
  if (request.method !== "POST") return reply("invalid", 405, { Allow: "POST" });
  if (!/^text\/csv(?:\s*;\s*charset="?utf-8"?)?$/i.test(request.headers.get("content-type") ?? "")
    || (request.headers.has("content-encoding") && request.headers.get("content-encoding") !== "identity")) {
    return reply("invalid", 415);
  }
  const auth = request.headers.get("authorization") ?? "";
  const result = await stageRoadnetCsv({
    bearer: auth.startsWith("Bearer ") ? auth.slice(7) : null,
    pieceId: request.headers.get("x-roadnet-piece"),
    kind: request.headers.get("x-roadnet-kind"),
    operationId: request.headers.get("x-roadnet-operation"),
    readBytes: (max) => readBounded(request, max),
  }, dependencies);
  return reply(result.status);
}
