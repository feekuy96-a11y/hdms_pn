"use client";

export type SplitDetourDirection = "ab" | "ba";
export type SplitDetourPoint = [lng: number, lat: number];
export type SplitDetourPhotoMime = "image/jpeg" | "image/png" | "image/webp";
export type SplitDetourPhotoInput = { mimeType: SplitDetourPhotoMime; dataBase64: string };
type Endpoint = { coord: SplitDetourPoint; caption?: string };
type SavedEndpoint = Endpoint & { url?: string };
type EndpointInput = Endpoint & { newPhoto?: SplitDetourPhotoInput; keepPhoto?: true };
type DirectionDetails<T> = {
  start: T;
  end: T;
  line: SplitDetourPoint[];
  routeNote?: string;
  guidance?: string;
  roadSide?: "left" | "right";
};
export type SplitDetourSavedDirection = DirectionDetails<SavedEndpoint>;
export type SplitDetourDirectionInput = DirectionDetails<EndpointInput>;
export type SplitDetourRecord = {
  revision: number;
  details: Partial<Record<SplitDetourDirection, SplitDetourSavedDirection>>;
};
type SplitRequest =
  | { action: "read"; detourId: string }
  | {
    action: "save";
    detourId: string;
    direction: SplitDetourDirection;
    expectedRevision: number;
    details: SplitDetourDirectionInput;
  };

export class SplitDetourApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "SplitDetourApiError";
  }
}

export function localSplitDetourAvailable(hostname = globalThis.location?.hostname): boolean {
  return process.env.NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_SAVE === "1" && hostname === "127.0.0.1";
}

export async function invokeSplitDetour(payload: SplitRequest): Promise<SplitDetourRecord> {
  if (!localSplitDetourAvailable()) throw new SplitDetourApiError(403, "ใช้ฟอร์มนี้จาก HDMS บนเครื่องเจ้าหน้าที่เท่านั้น");
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  let response: Response;
  try {
    response = await fetch(`${basePath}/api/local-split-detour/`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-hdms-local": "1" },
      body: JSON.stringify(payload),
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(payload.action === "save" ? 60_000 : 20_000),
    });
  } catch {
    // A mutation may have succeeded before the connection dropped; do not retry
    // it or route it through the anonymous legacy API.
    throw new SplitDetourApiError(503, payload.action === "save"
      ? "ไม่ยืนยันผลการบันทึก กรุณาเปิดข้อมูลล่าสุดเพื่อตรวจสอบก่อนลองใหม่"
      : "โหลดข้อมูลแยกฝั่งไม่สำเร็จ กรุณาลองใหม่");
  }
  if (!response.ok) {
    const status = response.status;
    const message = ({
      400: "ข้อมูลพิกัด แนวเส้น หรือรายละเอียดไม่ถูกต้อง",
      401: "เครื่องนี้ยังไม่ได้ตั้งค่าการเชื่อมต่อที่ได้รับอนุญาต",
      403: "ไม่อนุญาตให้เปิดฟอร์มบันทึกแยกฝั่ง",
      404: "ไม่พบทางเลี่ยง หรือยังไม่ได้เปิดระบบบันทึกแยกฝั่ง",
      409: "มีการแก้ไขข้อมูลหลังจากเปิดฟอร์ม กรุณาเปิดข้อมูลล่าสุดก่อนบันทึกใหม่",
      502: "ไม่ยืนยันผลจาก Supabase กรุณาโหลดข้อมูลล่าสุดก่อนลองใหม่",
      413: "รูปภาพมีขนาดใหญ่เกินกำหนด",
      422: "ข้อมูลพิกัด แนวเส้น หรือรายละเอียดไม่ถูกต้อง",
    } as Record<number,string>)[status] ?? "บันทึกหรือโหลดข้อมูลแยกฝั่งไม่สำเร็จ";
    throw new SplitDetourApiError(status, message);
  }
  const record: SplitDetourRecord = await response.json();
  if (!Number.isSafeInteger(record?.revision) || record.revision < 0 || !record.details ||
    typeof record.details !== "object" || Array.isArray(record.details)) {
    throw new SplitDetourApiError(502, "ได้รับข้อมูลแยกฝั่งในรูปแบบที่ระบบไม่รองรับ");
  }
  return record;
}

export async function encodeSplitDetourPhoto(file: File): Promise<SplitDetourPhotoInput> {
  const mimeType = file.type;
  if (mimeType !== "image/jpeg" && mimeType !== "image/png" && mimeType !== "image/webp") {
    throw new SplitDetourApiError(400, "เลือกรูป PNG, JPEG หรือ WebP");
  }
  if (file.size <= 0 || file.size > 2 * 1024 * 1024) {
    throw new SplitDetourApiError(413, "รูปภาพต้องมีขนาดไม่เกิน 2 MB");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return { mimeType, dataBase64: btoa(chunks.join("")) };
}
