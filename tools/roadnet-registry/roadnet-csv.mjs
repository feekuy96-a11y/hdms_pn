const MAX_BYTES = 8 * 1024 * 1024;
const MAX_RECORDS = 100_000;

export const ROADNET_CSV_HEADERS = Object.freeze({
  registry: Object.freeze(["District Code", "District Name", "Road No.", "CS No.", "Depot Code", "Depot Name", "Description", "Start", "End", "Length", "Proclaim Date", "Remark"]),
  pavement: Object.freeze(["เริ่ม", "สิ้นสุด", "ระยะทาง (กม.)", "ระยะทางต่อ 2 ช่องจราจร (กม.)", "ช่อง", "ช่องซ้าย", "ช่องขวา", "ประเภทฉนวนกั้นกลาง", "ความกว้างฉนวนกั้นกลาง", "Eq", "ภารกิจ", "ประเภททาง", "ลักษณะทาง", "ผิว", "ตำบล", "อำเภอ", "จังหวัด", "หมายเหตุ"]),
  row: Object.freeze(["กม. เริ่มต้น", "กม. สิ้นสุด", "ความกว้างเขตทางทั้งหมด", "ความกว้างของเขตทางซ้าย", "ความกว้างของเขตทางขวา", "หลักฐานอ้างอิง", "สถานะ", "หมายเหตุ"]),
});

function decodeRecords(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_BYTES) return { error: "file_size_or_type" };
  let input;
  try { input = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return { error: "invalid_utf8" }; }
  if (input.includes("\0")) return { error: "invalid_character" };

  const result = [];
  const token = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\n|$)/y;
  let row = [];
  for (let pos = 0; pos < input.length;) {
    token.lastIndex = pos;
    const match = token.exec(input);
    if (!match || token.lastIndex <= pos) return { error: "malformed_csv", row: result.length + 1 };
    row.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
    if (row.length > 19) return { error: "too_many_columns", row: result.length + 1 };
    pos = token.lastIndex;
    if (match[3] === ",") {
      if (pos < input.length) continue;
      row.push("");
    }
    result.push(row);
    row = [];
    if (result.length > MAX_RECORDS) return { error: "too_many_records" };
  }
  return { records: result };
}

function issue(code, row, severity = "error", relatedRow) {
  return { code, row, severity, ...(relatedRow === undefined ? {} : { relatedRow }) };
}

function decimalToMillimetres(integer, decimal = "") {
  const mm = Number(integer) * 1_000 + Number(decimal.padEnd(3, "0") || 0);
  return Number.isSafeInteger(mm) && mm >= 0 ? mm : null;
}

function unsignedMetres(text) {
  const m = text.trim().match(/^(\d+)(?:\.(\d{1,3}))?$/);
  return m ? decimalToMillimetres(m[1], m[2]) : null;
}

function kmPost(text) {
  const m = text.trim().match(/^(\d+)\s*\+\s*(\d{3})(?:\.(\d{1,3}))?$/);
  return m ? decimalToMillimetres(m[1] + m[2], m[3]) : null;
}

function identity(districtCode, roadNo, csNo, startMm, endMm) {
  if (![districtCode, roadNo, csNo].every(v => typeof v === "string" && /^\d+$/.test(v))
    || !Number.isSafeInteger(startMm) || !Number.isSafeInteger(endMm) || startMm < 0 || startMm >= endMm) return null;
  return { districtCode, roadNo, csNo, startMm, endMm };
}

function key(section) {
  return [section.districtCode, section.roadNo, section.csNo, section.startMm, section.endMm].join(":");
}

function nullable(text) {
  return text.trim() === "" || text.trim() === "-" ? null : text;
}

function numeric(text, parse, issues, row, code) {
  if (nullable(text) === null) return null;
  const value = parse(text);
  if (value === null) issues.push(issue(code, row));
  return value;
}

function laneCount(value) {
  const s = value.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

function markOverlaps(rows, issues) {
  const grouped = new Map();
  for (const row of rows) {
    const group = [row.section.districtCode, row.section.roadNo, row.section.csNo].join(":");
    if (!grouped.has(group)) grouped.set(group, []);
    grouped.get(group).push(row);
  }
  for (const group of grouped.values()) {
    group.sort((a, b) => a.startMm - b.startMm || a.endMm - b.endMm || a.row - b.row);
    let furthest;
    for (const row of group) {
      if (furthest && row.startMm < furthest.endMm) {
        issues.push(issue("overlapping_span", row.row, "warning", furthest.row));
      }
      if (!furthest || row.endMm > furthest.endMm) furthest = row;
    }
  }
}

function registryFields(cells, row, issues) {
  const [district, districtName, road, cs, depot, depotName, description, start, end, length, proclaimed, remark] = cells;
  const section = identity(district.trim(), road.trim(), cs.trim(), kmPost(start), kmPost(end));
  if (!section) {
    issues.push(issue("invalid_registry_identity_or_span", row));
    return null;
  }
  const lengthM = numeric(length, unsignedMetres, issues, row, "invalid_length");
  if (lengthM !== null && lengthM * 1_000 !== section.endMm - section.startMm) {
    issues.push(issue("length_difference", row, "warning"));
  }
  return {
    row, section, startMm: section.startMm, endMm: section.endMm, sourceStart: start, sourceEnd: end,
    districtName: nullable(districtName), depotCode: nullable(depot), depotName: nullable(depotName),
    description: nullable(description), lengthM, proclaimed: nullable(proclaimed), remark: nullable(remark),
  };
}

function accountFields(kind, cells, row, section, issues) {
  const [start, end] = cells;
  const startMm = kmPost(start);
  const endMm = kmPost(end);
  if (startMm === null || endMm === null || startMm >= endMm) {
    issues.push(issue("invalid_account_span", row));
    return null;
  }
  if (startMm < section.startMm || endMm > section.endMm) {
    issues.push(issue("outside_selected_piece", row));
    return null;
  }
  const range = { row, section, startMm, endMm, sourceStart: start, sourceEnd: end };
  if (kind === "row") {
    const [, , total, left, right, evidence, status, remark] = cells;
    const width = (value) => numeric(value, unsignedMetres, issues, row, "invalid_width");
    const totalWidthMm = width(total);
    const leftWidthMm = width(left);
    const rightWidthMm = width(right);
    if ([totalWidthMm, leftWidthMm, rightWidthMm].every(v => v !== null)
      && totalWidthMm !== leftWidthMm + rightWidthMm) {
      issues.push(issue("width_difference", row, "warning"));
    }
    return { ...range, totalWidthMm, leftWidthMm, rightWidthMm,
      evidence: nullable(evidence), status: nullable(status), remark: nullable(remark) };
  }
  const [, , length, twoLaneLength, lanes, leftLanes, rightLanes, medianType, medianWidth, eq,
    mission, roadType, roadCharacter, surface, subdistrict, district, province, remark] = cells;
  const dist = (value) => numeric(value, unsignedMetres, issues, row, "invalid_length");
  const count = (value) => numeric(value, laneCount, issues, row, "invalid_lane_count");
  const laneTotal = count(lanes);
  const laneLeft = count(leftLanes);
  const laneRight = count(rightLanes);
  if ([laneTotal, laneLeft, laneRight].every(v => v !== null) && laneTotal !== laneLeft + laneRight) {
    issues.push(issue("lane_count_difference", row, "warning"));
  }
  return { ...range, lengthM: dist(length), twoLaneLengthM: dist(twoLaneLength),
    laneTotal, laneLeft, laneRight, medianType: nullable(medianType),
    medianWidthMm: numeric(medianWidth, unsignedMetres, issues, row, "invalid_width"), eq: nullable(eq),
    mission: nullable(mission), roadType: nullable(roadType), roadCharacter: nullable(roadCharacter),
    surface: nullable(surface), subdistrict: nullable(subdistrict), district: nullable(district),
    province: nullable(province), remark: nullable(remark) };
}

/** Parse an operator-selected file for review only; diagnostics never repair or write records. */
export function previewRoadnetCsv(kind, bytes, selection) {
  const rows = [];
  const issues = [];
  const result = () => ({ kind, rows, issues, valid: !issues.some(item => item.severity === "error") });
  if (!Object.hasOwn(ROADNET_CSV_HEADERS, kind)) {
    issues.push(issue("unknown_contract", 0));
    return result();
  }
  const section = kind === "registry" || !selection ? null :
    identity(selection.districtCode, selection.roadNo, selection.csNo, selection.startMm, selection.endMm);
  if (kind !== "registry" && !section) {
    issues.push(issue("selection_required", 0));
    return result();
  }
  const decoded = decodeRecords(bytes);
  if (!decoded.records) {
    issues.push(issue(decoded.error, decoded.row ?? 0));
    return result();
  }
  const [actual, ...data] = decoded.records;
  const expected = ROADNET_CSV_HEADERS[kind];
  if (!actual || actual.length !== expected.length || !expected.every((title, i) => title === actual[i])) {
    issues.push(issue("header_mismatch", 1));
    return result();
  }
  const seen = new Map();
  for (const [index, cells] of data.entries()) {
    const row = index + 2;
    const trailingRegistryField = kind === "registry" && cells.length === expected.length + 1 && cells.at(-1) === "";
    if (cells.length !== expected.length && !trailingRegistryField) {
      issues.push(issue("column_count", row));
      continue;
    }
    const firstIssue = issues.length;
    const parsed = kind === "registry" ? registryFields(cells, row, issues) :
      accountFields(kind, cells, row, section, issues);
    if (!parsed || issues.slice(firstIssue).some(item => item.severity === "error")) continue;
    const fingerprint = kind === "registry" ? key(parsed.section) :
      JSON.stringify({ ...parsed, row: undefined, sourceStart: undefined, sourceEnd: undefined });
    if (seen.has(fingerprint)) {
      issues.push(issue(kind === "registry" ? "duplicate_registry_piece" : "duplicate_account_row", row, "error", seen.get(fingerprint)));
      continue;
    }
    seen.set(fingerprint, row);
    rows.push(parsed);
  }
  if (data.length === 0) issues.push(issue("no_data_records", 1));
  markOverlaps(rows, issues);
  return result();
}
