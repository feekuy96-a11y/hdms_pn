export const MAX_INTAKE_BYTES = 8192;
export type IntakePoint = [number, number];
export type ClosureIntake = { highway: string; kmA: string; kmB: string; detail: string; note: string; areaA: string; areaB: string; landmarkA: string; landmarkB: string; begins: string; ends: string; line: IntakePoint[] };

export function readClosureIntake(value: unknown): ClosureIntake | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).length !== 12) return null;
  const { highway, kmA, kmB, detail, note, areaA, areaB, landmarkA, landmarkB, begins, ends, line } = raw;
  const str = (v: unknown, limit: number): v is string => typeof v === "string" && v.length <= limit && !/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/.test(v);
  const date = (v: unknown): v is string => typeof v === "string" && (!v || (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) && Number.isFinite(Date.parse(v+"+07:00"))));
  const km = (s: unknown): s is string => typeof s === "string" && /^\d{1,4}\+\d{3}$/.test(s);
  const point = (p: unknown): p is IntakePoint => Array.isArray(p) && p.length === 2 &&
    typeof p[0] === "number" && Number.isFinite(p[0]) && p[0] >= 98 && p[0] <= 103 &&
    typeof p[1] === "number" && Number.isFinite(p[1]) && p[1] >= 5 && p[1] <= 8;
  if (typeof highway !== "string" || !/^\d{1,5}$/.test(highway) || !km(kmA) || !km(kmB) ||
      !str(detail, 500) || !detail.trim() || !str(note, 500) || !str(areaA, 180) || !str(areaB, 180) ||
      !str(landmarkA, 180) || !str(landmarkB, 180) || !date(begins) || !date(ends) || (ends && (!begins || ends <= begins)) ||
      !Array.isArray(line) || line.length < 2 || line.length > 12 || !line.every(point)) return null;
  const rounded: IntakePoint[] = line.map(([lon, lat]) => [Number(lon.toFixed(6)), Number(lat.toFixed(6))]);
  if (new Set(rounded.map(p => p.join(","))).size !== rounded.length) return null;
  return { highway, kmA, kmB, detail: detail.trim(), note: note.trim(), areaA: areaA.trim(), areaB: areaB.trim(),
    landmarkA: landmarkA.trim(), landmarkB: landmarkB.trim(), begins, ends, line: rounded };
}
