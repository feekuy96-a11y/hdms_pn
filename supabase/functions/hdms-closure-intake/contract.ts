export const MAX_INTAKE_BYTES = 4096;
export type IntakePoint = [number, number];
export type ClosureIntake = { highway: string; kmA: string; kmB: string; detail: string; line: IntakePoint[] };

export function readClosureIntake(value: unknown): ClosureIntake | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).length !== 5) return null;
  const { highway, kmA, kmB, detail, line } = raw;
  const km = (s: unknown): s is string => typeof s === "string" && /^\d{1,4}\+\d{3}$/.test(s);
  const point = (p: unknown): p is IntakePoint => Array.isArray(p) && p.length === 2 &&
    typeof p[0] === "number" && Number.isFinite(p[0]) && p[0] >= 98 && p[0] <= 103 &&
    typeof p[1] === "number" && Number.isFinite(p[1]) && p[1] >= 5 && p[1] <= 8;
  if (typeof highway !== "string" || !/^\d{1,5}$/.test(highway) || !km(kmA) || !km(kmB) ||
      typeof detail !== "string" || !detail.trim() || detail.length > 300 || /[\u0000-\u001f\u007f]/.test(detail) ||
      !Array.isArray(line) || line.length < 2 || line.length > 12 || !line.every(point)) return null;
  const rounded: IntakePoint[] = line.map(([lon, lat]) => [Number(lon.toFixed(6)), Number(lat.toFixed(6))]);
  if (new Set(rounded.map(p => p.join(","))).size !== rounded.length) return null;
  return { highway, kmA, kmB, detail: detail.trim(), line: rounded };
}
