import type { FloodRoute } from "@/db/default-data";
import { formatKmPostString, parseKmPostMeters } from "./highway-schema";

const referenceCollator = new Intl.Collator("th", { numeric: true });

function compareReferenceText(a: string, b: string): number {
  if (!a || !b) return Number(!a) - Number(!b);
  return referenceCollator.compare(a, b);
}

function compareReferenceKm(a: string, b: string): number {
  const aMeters = parseKmPostMeters(a) ?? Infinity;
  const bMeters = parseKmPostMeters(b) ?? Infinity;
  return aMeters === bMeters ? 0 : aMeters - bMeters;
}

export function compareFloodReferences(a: FloodRoute, b: FloodRoute): number {
  const road = (record: FloodRoute) => String(record.route_no ?? "").trim().replace(/^ทล\.?\s*/u, "");
  const section = (record: FloodRoute) => String(record.section_name ?? "").trim();
  return compareReferenceText(road(a), road(b))
    || compareReferenceText(section(a), section(b))
    || compareReferenceKm(a.km_start, b.km_start)
    || compareReferenceKm(a.km_end, b.km_end);
}

export function floodReferenceLabel(flood: FloodRoute): string {
  const road = String(flood.route_no ?? "").trim();
  const route = road ? (/^ทล\.?\s*/u.test(road) ? road : `ทล.${road}`) : "ไม่ระบุสายทาง";
  const section = String(flood.section_name ?? "").trim();
  const name = section ? `${route} - ${section}` : route;
  const start = formatKmPostString(flood.km_start);
  const end = formatKmPostString(flood.km_end);
  if (start && end && start !== end) return `${name} ระหว่าง กม.${start} ถึง กม.${end}`;
  return start || end ? `${name} กม.${start || end}` : name;
}
