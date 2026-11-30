"use client";

import type { MouseEvent } from "react";
import { FloodCard } from "@/components/public/FloodCard";
import { formatKmText } from "@/components/public/public-route-helpers";
import type { FloodRoute } from "@/db/default-data";
import { resolveEffectiveRoadSide } from "@/lib/flood-event-schema";
import { parseKmPostMeters } from "@/lib/highway-schema";

type Pair = [left: FloodRoute, right: FloodRoute];

const normalize = (value?: string | null) => String(value ?? "").trim().normalize("NFC").replace(/\s+/g, " ");
const toArabic = (value?: string | null) => String(value ?? "").replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50));

function reportIntervalKey(report: FloodRoute): string | null {
  const side = resolveEffectiveRoadSide(report);
  if (side !== "LEFT" && side !== "RIGHT") return null;
  const route = toArabic(normalize(report.route_no)).replace(/^(ทล|ปน)\.?\s*/i, "$1.").toLowerCase();
  const highway = route.match(/^(?:ทล\.)?0*(\d+)$/);
  const section = normalize(report.section_name).replace(/^ตอน\s+/, "");
  const start = parseKmPostMeters(toArabic(report.km_start));
  const end = parseKmPostMeters(toArabic(report.km_end));
  if (!route || !section || start === null || end === null || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < 0) return null;
  return JSON.stringify([highway ? `ทล.${highway[1]}` : route, section, Math.min(start, end), Math.max(start, end)]);
}

/** Filter first; do not bring a hidden opposite-side report back or guess pairs for ambiguous duplicates. */
export function groupFloodReports(reports: readonly FloodRoute[]): (FloodRoute | Pair)[] {
  const buckets = new Map<string, FloodRoute[]>();
  const keysByReport = new Map<FloodRoute, string>();
  for (const report of reports) {
    const key = reportIntervalKey(report);
    if (!key) continue;
    keysByReport.set(report, key);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(report);
    else buckets.set(key, [report]);
  }
  const emitted = new Set<string>();
  const groups: (FloodRoute | Pair)[] = [];
  for (const report of reports) {
    const key = keysByReport.get(report);
    const bucket = key ? buckets.get(key) : null;
    const [first, second] = bucket ?? [];
    const firstControlSection = normalize(first?.direction_meta?.controlSectionId);
    const secondControlSection = normalize(second?.direction_meta?.controlSectionId);
    const conflict = firstControlSection && secondControlSection && firstControlSection !== secondControlSection;
    if (!key || bucket?.length !== 2 || conflict || resolveEffectiveRoadSide(first) === resolveEffectiveRoadSide(second)) {
      groups.push(report);
      continue;
    }
    if (emitted.has(key)) continue;
    emitted.add(key);
    groups.push(resolveEffectiveRoadSide(first) === "LEFT" ? [first, second] : [second, first]);
  }
  return groups;
}

export function FloodReportGroups({
  floods,
  selectedFloodId,
  detourCountByFloodId,
  onSelect,
  onOpenDetours,
  onContact,
}: {
  floods: readonly FloodRoute[];
  selectedFloodId: string | null;
  detourCountByFloodId: ReadonlyMap<string, number>;
  onSelect: (flood: FloodRoute) => void;
  onOpenDetours: (flood: FloodRoute) => void;
  onContact: (flood: FloodRoute, event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const renderReport = (flood: FloodRoute, insidePairedGroup = false) => (
    <FloodCard
      key={flood.id}
      flood={flood}
      selected={flood.id === selectedFloodId}
      detourCount={detourCountByFloodId.get(flood.id) ?? 0}
      onSelect={onSelect}
      onOpenDetours={onOpenDetours}
      onContact={(event) => onContact(flood, event)}
      insidePairedGroup={insidePairedGroup}
    />
  );

  return groupFloodReports(floods).map((group) => {
    if (!Array.isArray(group)) return renderReport(group);
    const [left, right] = group;
    const heading = `${/^(?:ทล|ปน)\.?\s*/i.test(left.route_no) ? left.route_no : `ทล.${left.route_no}`} · ${left.section_name.trim()}`;
    const kmRange = `${formatKmText(left.km_start)} – ${formatKmText(left.km_end)}`;
    return (
      <section key={JSON.stringify([left.id, right.id])} aria-label={`เทียบรายงานสองฝั่ง ${heading} ${kmRange}`}
        className="space-y-2 rounded-2xl border border-surface bg-surface-card p-2.5 sm:p-3">
        <header className="px-1">
          <h3 className="break-words font-heading text-sm font-bold leading-snug text-white">{heading}</h3>
          <p className="mt-1 text-xs font-medium text-amber-200/95">{kmRange}</p>
          <p className="mt-1 text-xs leading-snug text-slate-300">
            มีรายงานแยกสองฝั่ง ซ้ายและขวาอ้างอิงเมื่อหันไปทางหลักกิโลเมตรที่เพิ่มขึ้น
          </p>
        </header>
        {renderReport(left, true)}
        {renderReport(right, true)}
      </section>
    );
  });
}
