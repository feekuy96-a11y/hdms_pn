import type { SystemDataPayload } from "@/db/default-data";
import { cleanHighwaySectionName, groupHighwayFeatures, parseKmPostMeters, type HighwayDirectionCode } from "@/lib/highway-schema";
import { sliceBranchByKmRange } from "./map-management-helpers";

type Point = [number, number];
const asRoute = (value: string) => String(value).replace(/^ทล\.?/i, "").trim().replace(/^0+(?=\d)/, "");
const validPoint = (point: unknown): point is Point => Array.isArray(point) && point.length >= 2 &&
  Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;

/** Only accept a unique named recorded section, explicit main branches, and KM coverage of both endpoints. */
export function resolveFloodRecordedKmGeometry(input: {
  highwayLayers: SystemDataPayload["highwayLayers"];
  routeNo: string; sectionName: string; kmStart: string; kmEnd: string;
  roadSide: string; directionCode: string; divided: boolean; carriagewayResolved: boolean;
}): { forward: Point[]; reverse: Point[] } | null {
  const name = cleanHighwaySectionName(input.sectionName);
  const kmStart = parseKmPostMeters(input.kmStart), kmEnd = parseKmPostMeters(input.kmEnd);
  const allowed = (input.roadSide === "LEFT" && input.directionCode === "A_TO_B") ||
    (input.roadSide === "RIGHT" && input.directionCode === "B_TO_A") ||
    (input.roadSide === "BOTH" && input.directionCode === "BOTH");
  if (!allowed || !input.carriagewayResolved || !asRoute(input.routeNo) || !name || kmStart === null || kmEnd === null || kmStart >= kmEnd) return null;
  const covers = (start: unknown, end: unknown) => {
    const a = parseKmPostMeters(start), b = parseKmPostMeters(end);
    return a !== null && b !== null && a !== b && kmStart >= Math.min(a,b) && kmEnd <= Math.max(a,b);
  };
  const matches = groupHighwayFeatures(input.highwayLayers).filter(group =>
    asRoute(group.routeNo) === asRoute(input.routeNo) && cleanHighwaySectionName(group.sectionName) === name && covers(group.kmStart, group.kmEnd));
  if (matches.length !== 1) return null;
  const group = matches[0];
  const features = input.highwayLayers.filter(l => l.layer_id === group.layerId);
  if (features.length !== 1) return null;
  const source = features[0].geojson_data?.features;
  if (!Array.isArray(source)) return null;
  const branch = (direction: HighwayDirectionCode) => {
    const found = group.branches.filter(item => {
      const feature = source[item.featureIdx], props = feature?.properties;
      return item.branchType === "MAIN_CARRIAGEWAY" && item.directionCode === direction &&
        props?.direction_code === direction && props.direction_verified !== false &&
        feature?.geometry?.type === "LineString" && item.coordinates.length >= 2 &&
        item.coordinates.every(validPoint) && covers(props.km_start, props.km_end);
    });
    return found.length === 1 ? found[0] : undefined;
  };
  const primary = branch(input.divided ? "A_TO_B" : "BOTH");
  const reverse = input.divided && input.directionCode !== "A_TO_B" ? branch("B_TO_A") : undefined;
  if (!primary || (input.divided && input.directionCode !== "A_TO_B" && !reverse)) return null;
  const slice = (selected: typeof primary, wantReverse: boolean) => selected
    ? sliceBranchByKmRange(selected, primary, group.kmStart, group.kmEnd, input.kmStart, input.kmEnd, wantReverse)
    : [];
  const forward = input.directionCode === "B_TO_A" ? slice(reverse ?? primary, true) : slice(primary, false);
  const back = input.divided && input.directionCode === "BOTH" ? slice(reverse, true) : [];
  const validLine = (line: Point[]) => line.length >= 2 && line.every(validPoint) &&
    line.some(([lon,lat], i) => i > 0 && (lon !== line[0][0] || lat !== line[0][1]));
  return validLine(forward) && (!(input.divided && input.directionCode === "BOTH") || validLine(back))
    ? { forward, reverse: back } : null;
}
