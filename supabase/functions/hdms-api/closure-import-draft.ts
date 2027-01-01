export type ClosureDraftCoordinate = [number, number];

export type ClosureDraftStop = {
  position: ClosureDraftCoordinate;
  km: string;
  area: string;
  landmark: string;
  photo: string;
};

export type ClosureImportDraft = {
  version: 1;
  eventId: string;
  roadMode: "MAP_AB";
  direction: "BOTH";
  route: string;
  section: string;
  begins: string;
  reason: string;
  note: string;
  a: ClosureDraftStop;
  b: ClosureDraftStop;
  line: ClosureDraftCoordinate[];
  detourIds: string[];
  savedAt: string;
};

const point = (value: unknown): value is ClosureDraftCoordinate =>
  Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) &&
  Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90 &&
  (value[0] !== 0 || value[1] !== 0);

const km = (value: unknown) => {
  const match = typeof value === "string" && /^(\d{1,4})\+(\d{3})$/.exec(value);
  return match ? Number(match[1]) * 1000 + Number(match[2]) : -1;
};

const distance = (a: ClosureDraftCoordinate, b: ClosureDraftCoordinate) => {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad, dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
};

const bounded = (value: unknown, max: number, required = false): value is string =>
  typeof value === "string" && value.length <= max && (!required || Boolean(value.trim()));

const stop = (value: unknown): value is ClosureDraftStop => {
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  return point(p.position) && km(p.km) >= 0 && bounded(p.area, 180, true) &&
    bounded(p.landmark, 180, true) && typeof p.photo === "string" && p.photo.length < 320000 &&
    (p.photo === "" || /^data:image\/(jpeg|webp);base64,[a-z0-9+/=]+$/i.test(p.photo));
};

export function closureImportDraft(value: unknown, eventId: string): ClosureImportDraft | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Record<string, unknown>;
  if (p.version !== 1 || p.eventId !== eventId || !bounded(eventId, 128, true) ||
      !bounded(p.route, 80, true) || !bounded(p.section, 260) ||
      !bounded(p.reason, 500, true) || !bounded(p.note, 500) ||
      !bounded(p.begins, 100, true) || !bounded(p.savedAt, 100, true) ||
      p.roadMode !== "MAP_AB" || p.direction !== "BOTH" ||
      !stop(p.a) || !stop(p.b) || km(p.b.km) <= km(p.a.km) ||
      distance(p.a.position, p.b.position) < 1 ||
      !Array.isArray(p.line) || p.line.length < 2 || p.line.length > 2000 ||
      !p.line.every(point) || distance(p.a.position, p.line[0]) > 40 ||
      distance(p.b.position, p.line[p.line.length - 1]) > 40 ||
      !Array.isArray(p.detourIds) || p.detourIds.length > 60 ||
      !p.detourIds.every(id => bounded(id, 128, true))) return null;

  return {
    version: 1,
    eventId,
    roadMode: "MAP_AB",
    direction: "BOTH",
    route: p.route,
    section: p.section,
    reason: p.reason,
    note: p.note,
    begins: p.begins,
    savedAt: p.savedAt,
    detourIds: [...p.detourIds],
    a: {
      position: [p.a.position[0], p.a.position[1]],
      km: p.a.km,
      area: p.a.area,
      landmark: p.a.landmark,
      photo: p.a.photo,
    },
    b: {
      position: [p.b.position[0], p.b.position[1]],
      km: p.b.km,
      area: p.b.area,
      landmark: p.b.landmark,
      photo: p.b.photo,
    },
    line: p.line.map(([lon, lat]) => [lon, lat]),
  };
}
