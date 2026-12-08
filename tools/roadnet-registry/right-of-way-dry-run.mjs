import { parseRegistryKmPost, selectRegistrySection } from "../../lib/roadnet-registry.ts";

// Internal synthetic adapter contract, NOT physical Roadnet CSV headings/order.
export const ROW_DRY_RUN_PROFILE = Object.freeze([
  "kmStart", "kmEnd", "widthTotal", "widthLeft", "widthRight", "evidence", "status", "remarks",
]);

function scaleMm(metres, fraction = 0) {
  const mm = metres * 1000 + fraction;
  return Number.isSafeInteger(mm) && metres >= 0 ? mm : null;
}

function parseChainageMm(text) {
  const match = /^(\d+\s*\+\s*\d{3})(?:\.(\d{1,3}))?$/.exec(text.trim());
  if (!match) return null;
  const metres = parseRegistryKmPost(match[1]);
  return metres === null ? null : scaleMm(metres, Number((match[2] ?? "").padEnd(3, "0")));
}

function parseWidthMm(text) {
  if (!text.trim()) return null;
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(text.trim());
  if (!match) return undefined;
  return scaleMm(Number(match[1]), Number((match[2] ?? "").padEnd(3, "0"))) ?? undefined;
}

// Dry-run on pre-tokenized synthetic rows; no file decoding, mapping guesses, writes or publication.
export function previewRightOfWayRows(routes, key, header, records) {
  const section = selectRegistrySection(routes, key.ownerCode, key.routeCode, key.sectionCode);
  if (!section) return { status: "unknown_section" };
  if (header.length !== ROW_DRY_RUN_PROFILE.length || !header.every((field, i) => field === ROW_DRY_RUN_PROFILE[i]))
    return { status: "unknown_profile" };

  const sectionStart = Number.isSafeInteger(section.kmStartM) ? scaleMm(section.kmStartM) : null;
  const sectionEnd = Number.isSafeInteger(section.kmEndM) ? scaleMm(section.kmEndM) : null;
  if (sectionStart === null || sectionEnd === null || sectionStart >= sectionEnd)
    return { status: "invalid_section_bounds" };

  const rows = [];
  const errors = [];
  records.forEach((cells, index) => {
    const sourceRow = index + 2;
    if (cells.length !== ROW_DRY_RUN_PROFILE.length || cells.some(cell => typeof cell !== "string")) {
      errors.push({sourceRow, code:"columns"});
      return;
    }
    const [kmStart, kmEnd, widthTotal, widthLeft, widthRight, evidence, status, remarks] = cells;
    const kmStartMm = parseChainageMm(kmStart), kmEndMm = parseChainageMm(kmEnd);
    if (kmStartMm === null || kmEndMm === null || kmStartMm >= kmEndMm) {
      errors.push({sourceRow, code:"chainage"});
      return;
    }
    if (kmStartMm < sectionStart || kmEndMm > sectionEnd) {
      errors.push({sourceRow, code:"outside_section"});
      return;
    }
    const widthTotalMm = parseWidthMm(widthTotal), widthLeftMm = parseWidthMm(widthLeft), widthRightMm = parseWidthMm(widthRight);
    if (widthTotalMm === undefined || widthLeftMm === undefined || widthRightMm === undefined) {
      errors.push({sourceRow, code:"width"});
      return;
    }
    const flags = [];
    if (widthTotalMm !== null && widthLeftMm !== null && widthRightMm !== null &&
        widthTotalMm - widthLeftMm !== widthRightMm) flags.push("width_discrepancy");
    rows.push({sourceRow, source:{kmStart, kmEnd, widthTotal, widthLeft, widthRight, evidence, status, remarks},
      kmStartMm, kmEndMm, widthTotalMm, widthLeftMm, widthRightMm, flags});
  });

  let furthest;
  for (const row of [...rows].sort((a, b) => a.kmStartMm - b.kmStartMm || b.kmEndMm - a.kmEndMm)) {
    if (furthest && row.kmStartMm < furthest.kmEndMm) {
      row.flags.push("overlap");
      if (!furthest.flags.includes("overlap")) furthest.flags.push("overlap");
    }
    if (!furthest || row.kmEndMm > furthest.kmEndMm) furthest = row;
  }
  return {status:"preview", section:{ownerCode:key.ownerCode, routeCode:key.routeCode, sectionCode:key.sectionCode}, rows, errors};
}
