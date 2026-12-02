export type DetourTurnPoint = { direction: "FORWARD" | "REVERSE"; number: number; coordinate: [number, number] };
export type DetourTurnPreview = {
  direction: "FORWARD" | "REVERSE";
  line: [number, number][];
  points: DetourTurnPoint[];
};

const branchTypes = new Set(["fork", "on ramp", "off ramp", "roundabout", "rotary"]);
const directionalTypes = new Set(["turn", "end of road", "continue", "merge"]);
const turns = new Set(["left", "right", "sharp left", "sharp right", "slight left", "slight right", "uturn"]);

export function getOsrmDetourTurn(type: string, modifier: string, value: unknown): [number, number] | undefined {
  if (!branchTypes.has(type) && !(directionalTypes.has(type) && turns.has(modifier))) return;
  if (!Array.isArray(value) || value.length !== 2) return;
  const [lon, lat] = value;
  if (typeof lon !== "number" || typeof lat !== "number" || !Number.isFinite(lon) || !Number.isFinite(lat)
    || Math.abs(lon) > 180 || Math.abs(lat) > 90 || (lat === 0 && lon === 0)) return;
  return [lon, lat];
}
