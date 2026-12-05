import { SplitDetourApiError, type SplitDetourDirection, type SplitDetourDirectionInput, type SplitDetourSavedDirection } from "./split-detour-api";

export type DraftMode = "TWO_WAY" | "FORWARD_ONLY" | "REVERSE_ONLY";
export type DraftShared = { name: string; mode: DraftMode; eventId?: string };
export type DraftSummary = { detourId: string; revision: number; shared: DraftShared & { status: "DRAFT" } };
export type DraftRecord = DraftSummary & { directionRevisions?: Record<SplitDetourDirection, number>; details: Partial<Record<SplitDetourDirection, SplitDetourSavedDirection>> };
type Write =
  | { action: "createDraft"; shared: DraftShared }
  | { action: "updateDraftShared"; detourId: string; expectedRevision: number; shared: DraftShared }
  | ({ action: "saveDraftDirection"; detourId: string; direction: SplitDetourDirection; details: SplitDetourDirectionInput } &
    ({ expectedRevision: number } | { expectedDirectionRevision: number }));
export type PendingDraftWrite = Write & { operationId: string };
type Read = { action: "listDrafts"; cursor?: string; limit: number } | { action: "readDraft"; detourId: string };
export type DraftPage = { items: DraftSummary[]; cursor?: string };
export type DraftRequestInput = Read | PendingDraftWrite;
export type DraftRequester = {
  (input: Extract<Read, { action: "listDrafts" }>): Promise<DraftPage>;
  (input: Exclude<Read, { action: "listDrafts" }> | PendingDraftWrite): Promise<DraftRecord>;
};

export function privateAggregateAvailable() {
  return process.env.NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_AGGREGATE === "1" && globalThis.location?.hostname === "127.0.0.1";
}

export function prepareDraftWrite(input: Write, uncertain?: PendingDraftWrite): PendingDraftWrite {
  if (!uncertain) return { ...input, operationId: crypto.randomUUID() };
  const { operationId, ...previous } = uncertain;
  if (!operationId || JSON.stringify(previous) !== JSON.stringify(input))
    throw new SplitDetourApiError(409, "ยังไม่ยืนยันรายการก่อนหน้า กรุณาลองอีกครั้งด้วยข้อมูลเดิม");
  return uncertain;
}

export const uncertainWrite = (error: unknown): boolean =>
  !(error instanceof SplitDetourApiError) || error.status >= 500;

const validId = (id: unknown) => typeof id === "string" && /^D2-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
function validSummary(value: DraftSummary | null | undefined): value is DraftSummary {
  return !!value && validId(value.detourId) && Number.isSafeInteger(value.revision) && value.revision > 0 &&
    value.shared?.status === "DRAFT" && typeof value.shared.name === "string" && value.shared.name.trim().length > 0 &&
    ["TWO_WAY", "FORWARD_ONLY", "REVERSE_ONLY"].includes(value.shared.mode) &&
    (value.shared.eventId === undefined || typeof value.shared.eventId === "string");
}
function validRecord(value: DraftRecord | null): value is DraftRecord {
  if (!value || !validSummary(value) || !value.details || typeof value.details !== "object" || Array.isArray(value.details)) return false;
  const point = (coord: unknown) => Array.isArray(coord) && coord.length === 2 && typeof coord[0] === "number" &&
    typeof coord[1] === "number" && Number.isFinite(coord[0]) && Number.isFinite(coord[1]) &&
    Math.abs(coord[0]) <= 180 && Math.abs(coord[1]) <= 90;
  return Object.entries(value.details).every(([direction, detail]) =>
    (direction === "ab" || direction === "ba") && !!detail && point(detail.start?.coord) && point(detail.end?.coord) &&
    Array.isArray(detail.line) && detail.line.length >= 2 && detail.line.length <= 300 && detail.line.every(point) &&
    (detail.roadSide === undefined || detail.roadSide === "left" || detail.roadSide === "right"));
}
export function privateDraftRequest(input: Extract<Read, { action: "listDrafts" }>): Promise<DraftPage>;
export function privateDraftRequest(input: Exclude<Read, { action: "listDrafts" }> | PendingDraftWrite): Promise<DraftRecord>;
export async function privateDraftRequest(input: Read | PendingDraftWrite): Promise<DraftPage | DraftRecord> {
  if (!privateAggregateAvailable()) throw new SplitDetourApiError(403, "ฟอร์มทางเลี่ยงแยกฝั่งใช้ได้จากเครื่องเจ้าหน้าที่ที่ตั้งค่าไว้เท่านั้น");
  return draftRequestFromResponse(input, () => fetch(`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/api/local-split-detour-drafts/`, {
      method: "POST", credentials: "omit", cache: "no-store",
      headers: { "Content-Type": "application/json", "x-hdms-local": "1" },
      body: JSON.stringify(input), signal: AbortSignal.timeout("operationId" in input ? 60_000 : 20_000),
    }));
}

export async function draftRequestFromResponse(input: DraftRequestInput, send: () => Promise<Response>, onDenied?: () => void): Promise<DraftPage | DraftRecord> {
  let response: Response;
  try { response = await send(); }
  catch { throw new SplitDetourApiError(503, "ยังยืนยันผลไม่ได้ กรุณาลองอีกครั้งด้วยข้อมูลเดิม"); }
  if (response.status === 401 || response.status === 403) onDenied?.();
  if (!response.ok) throw new SplitDetourApiError(response.status, response.status === 409
    ? "รายการถูกแก้ไขแล้วหรือทิศทางขัดกับข้อมูลที่บันทึก กรุณาตรวจรายการล่าสุด"
    : "เปิดหรือบันทึกข้อมูลไม่สำเร็จ");
  const v = await response.json().catch(() => null);
  if (input.action === "listDrafts" && Array.isArray(v?.items) && v.items.every(validSummary) &&
    (v.cursor === undefined || typeof v.cursor === "string")) return v;
  if (input.action !== "listDrafts" && validRecord(v) &&
    (!("detourId" in input) || v.detourId === input.detourId)) return v;
  throw new SplitDetourApiError(502, "ได้รับข้อมูลในรูปแบบที่ระบบไม่รองรับ");
}
