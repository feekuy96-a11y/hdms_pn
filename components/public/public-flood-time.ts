const bangkok: Intl.DateTimeFormatOptions = { timeZone: "Asia/Bangkok" };
const recordedZone = /T.*(?:Z|[+-]\d{2}:?\d{2})$/i;

function recordedDate(value: unknown): Date | null {
  if (typeof value !== "string" || !recordedZone.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function resolvePublicFloodTimestamp(updatedAt: unknown, directionMeta: unknown): Date | null {
  const fromRow = recordedDate(updatedAt);
  if (fromRow) return fromRow;

  // Read raw metadata, not parseFloodDirectionMeta's generated fallback timestamp.
  let source = directionMeta;
  if (typeof source === "string") {
    try { source = JSON.parse(source); } catch { return null; }
  }
  return source && typeof source === "object" && "updatedAt" in source
    ? recordedDate(source.updatedAt)
    : null;
}

export function formatPublicFloodDetailTime(date: Date | null): string {
  return date?.toLocaleString("th-TH", bangkok) ?? "ไม่ระบุ";
}

export function formatPublicFloodHistoryTime(value: unknown, clockOnly = false): string {
  const date = recordedDate(value);
  if (!date) return "ไม่ระบุเวลา";
  const text = clockOnly
    ? date.toLocaleTimeString("th-TH", { ...bangkok, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    : date.toLocaleString("th-TH", { ...bangkok, dateStyle: "short", timeStyle: "short" });
  return `${text} น.`;
}

export function formatPublicFloodCardTime(date: Date | null, now = Date.now()): string {
  const age = date ? now - date.getTime() : NaN;
  if (!date || !Number.isFinite(age) || age < 0) return "ยังไม่ทราบเวลารายงาน";
  const mins = Math.floor(age / 60_000);
  if (mins < 1) return "รายงานอัปเดต เมื่อสักครู่";
  if (mins < 60) return `รายงานอัปเดต ${mins} นาทีที่แล้ว`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `รายงานอัปเดต ${hours} ชม.ที่แล้ว`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `รายงานอัปเดต ${days} วันที่แล้ว`;
  return `รายงานอัปเดต ${date.toLocaleDateString("th-TH", { ...bangkok, day: "numeric", month: "short", year: "2-digit" })}`;
}
