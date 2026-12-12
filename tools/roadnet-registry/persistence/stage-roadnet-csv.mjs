import { previewRoadnetCsv } from "../roadnet-csv.mjs";

const KIND = new Set(["pavement", "row"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const INVITE = /^rni1_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const MAX_BYTES = 8 * 1024 * 1024;
const STAGE_STATUS = new Set(["staged", "replayed", "denied", "invalid", "conflict"]);
const FIELDS = {
  row: ["totalWidthMm", "leftWidthMm", "rightWidthMm", "evidence", "status", "remark"],
  pavement: [
    "lengthM", "twoLaneLengthM", "laneTotal", "laneLeft", "laneRight", "medianType",
    "medianWidthMm", "eq", "mission", "roadType", "roadCharacter", "surface",
    "subdistrict", "district", "province", "remark",
  ],
};

async function sha256(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    n => n.toString(16).padStart(2, "0")).join("");
}

function validSection(section) {
  return section !== null && typeof section === "object" &&
    [section.districtCode, section.roadNo, section.csNo].every(v => typeof v === "string" && /^\d{1,12}$/.test(v)) &&
    Number.isSafeInteger(section.startMm) && Number.isSafeInteger(section.endMm) &&
    section.startMm >= 0 && section.endMm > section.startMm && section.endMm < 1_000_000_000_000_000;
}

/**
 * Unmounted boundary. Both dependencies must be trusted; the staging RPC
 * re-authorizes a grant atomically, so an earlier read is never write authority.
 * This module issues no invites, authenticates no users and does not connect to a DB.
 */
export async function stageRoadnetCsv(request, dependencies) {
  const status = (code) => ({ status: code });
  if (!request || typeof request.bearer !== "string" || !INVITE.test(request.bearer)
    || typeof request.pieceId !== "string" || !UUID.test(request.pieceId) || !KIND.has(request.kind)) {
    return status("denied");
  }
  if (!dependencies || typeof dependencies.authorize !== "function" || typeof dependencies.stage !== "function") {
    return status("unavailable");
  }
  const { bearer, pieceId, kind, operationId } = request;
  try {
    const inviteHash = await sha256(new TextEncoder().encode(bearer));
    const scope = await dependencies.authorize({ inviteHash, pieceId, kind });
    if (!scope || scope.pieceId !== pieceId || scope.kind !== kind || !validSection(scope.section)) {
      return status("denied");
    }
    if (typeof operationId !== "string" || !UUID.test(operationId)) return status("invalid");
    const input = typeof request.readBytes === "function" ? await request.readBytes(MAX_BYTES) : request.bytes;
    if (!(input instanceof Uint8Array) || input.byteLength > MAX_BYTES) return status("invalid");
    // Preserve the exact bytes for both validation and idempotency. Strip BOM
    // only inside the parser, not before hashing.
    const bytes = Uint8Array.from(input);
    const preview = previewRoadnetCsv(kind, bytes, scope.section);
    if (!preview.valid || preview.rows.length > 500) return status("invalid");
    if (preview.issues.length) return status("review_required");
    const rows = preview.rows.map(row => ({
      startMm: row.startMm,
      endMm: row.endMm,
      data: Object.fromEntries(["row", "sourceStart", "sourceEnd", ...FIELDS[kind]].map(k => [k, row[k]])),
    }));
    // JSONB adds whitespace and has a database-native size cap. Its strict
    // bound is rechecked by the database even if this local bound misses it.
    if (new TextEncoder().encode(JSON.stringify(rows)).length > 262144) return status("invalid");
    const fileSha256 = await sha256(bytes);
    const result = await dependencies.stage({ inviteHash, pieceId, kind, operationId, fileSha256, rows });
    return status(STAGE_STATUS.has(result) ? result : "unavailable");
  } catch {
    // Never return the exception: dependency failures can include input or credentials.
    return status("unavailable");
  }
}
