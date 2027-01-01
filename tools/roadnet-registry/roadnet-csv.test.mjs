import assert from "node:assert/strict";
import test from "node:test";
import { previewRoadnetCsv, ROADNET_CSV_HEADERS } from "./roadnet-csv.mjs";

const csv = (kind, rows, bom = true) =>
  Buffer.from((bom ? "\uFEFF" : "") + [ROADNET_CSV_HEADERS[kind].join(","), ...rows].join("\r\n") + "\r\n");
const registry = (start, end, remark = "") =>
  ["099", "Synthetic district", "0007", "0081", "0002", "Depot", '"ชื่อ, แถว"', start, end, "", "unknown", remark].join(",");
const selection = { districtCode: "099", roadNo: "0007", csNo: "0081", startMm: 0, endMm: 1_000_000 };
const way = (start, end, total = "42.10", lhs = "21.05", rhs = "21.05", note = "") =>
  [start, end, total, lhs, rhs, "evidence", "unverified", note].join(",");
const pavement = (start, end, lanes = ["4", "1", "3"], medianWidth = "-", surface = "วัสดุพื้นผิว") =>
  [start, end, "0.120", "0.240", ...lanes, "-", medianWidth, "-", "ภารกิจ", "ทางขนาน", "-", surface,
    "ตำบล", "อำเภอ", "จังหวัด", "-"].join(",");

test("registry keeps zero, qualified codes and two pieces of one control section without joining their gap", () => {
  const result = previewRoadnetCsv("registry", csv("registry", [
    registry("0+000", "0+400", '"บรรทัดหนึ่ง,\r\n ""รหัส""",'), registry("0+600", "1+000", ","),
  ]));
  assert.equal(result.valid, true);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.rows.map(({ section }) => section), [
    { ...selection, endMm: 400_000 }, { ...selection, startMm: 600_000 },
  ]);
  assert.equal(result.rows[0].description, "ชื่อ, แถว");
  assert.equal(result.rows[0].remark, 'บรรทัดหนึ่ง,\r\n "รหัส"');
  assert.equal(result.rows[1].remark, null);
});

test("strict UTF-8, ordered headers, rules on trailing columns and quoting", () => {
  assert.equal(previewRoadnetCsv("registry", Uint8Array.of(0xff)).issues[0].code, "invalid_utf8");
  assert.equal(previewRoadnetCsv("registry", Buffer.from("x,y")).issues[0].code, "header_mismatch");
  assert.equal(previewRoadnetCsv("registry", csv("registry", [registry("0+000", "0+100", '"x"junk')])).issues[0].code, "malformed_csv");
  assert.equal(previewRoadnetCsv("registry", csv("registry", [registry("0+000", "0+100", ",not-empty")])).issues[0].code, "column_count");
  assert.equal(previewRoadnetCsv("row", csv("row", [way("0+000", "0+100", "5", "3", "2", ",")]), selection).issues[0].code, "column_count");
  assert.equal(previewRoadnetCsv("registry", Buffer.from(csv("registry", [registry("0+000", "0+100", ",")], false).toString().trimEnd())).valid, true);
  assert.equal(previewRoadnetCsv("registry", csv("registry", [])).issues[0].code, "no_data_records");
});

test("account selection is explicit and never bridges disjoint registry pieces", () => {
  assert.equal(previewRoadnetCsv("row", csv("row", [way("0+000", "0+100")])).issues[0].code, "selection_required");
  const chosenPiece = { ...selection, endMm: 400_000 };
  const result = previewRoadnetCsv("row", csv("row", [
    way("0+100.725", "0+400.0"), way("0+400", "0+600"), way("100", "0+200"),
  ]), chosenPiece);
  assert.equal(result.valid, false);
  assert.deepEqual(result.issues.map(i => i.code), ["outside_selected_piece", "invalid_account_span"]);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].startMm, 100_725);
  assert.equal(result.rows[0].endMm, 400_000);
  assert.deepEqual(result.rows[0].section, chosenPiece);
});

test("ROW retains values on width mismatch and overlapping distinct rows; touching spans are not overlaps", () => {
  const result = previewRoadnetCsv("row", csv("row", [
    way("0+000", "0+050", "10.011", "5", "5"),
    way("0+050", "0+075", "5", "3", "2"),
    way("0+065", "0+080", "5", "3", "2"),
  ]), selection);
  assert.equal(result.valid, true);
  assert.deepEqual(result.issues.map(i => [i.code, i.row, i.relatedRow]), [
    ["width_difference", 2, undefined], ["overlapping_span", 4, 3],
  ]);
  assert.equal(result.rows[0].totalWidthMm, 10_011);
  assert.equal(result.rows[0].leftWidthMm, 5_000);
  assert.equal(result.rows[0].rightWidthMm, 5_000);
});

test("pavement maps typed widths, km distances, sided lane counts and unknowns without inferring", () => {
  const result = previewRoadnetCsv("pavement", csv("pavement", [
    pavement("0+000", "0+120"), pavement("0+120", "0+240", ["4", "2", "1"], "0.25", "-"),
  ]), selection);
  assert.equal(result.valid, true);
  assert.deepEqual(result.issues.map(i => i.code), ["lane_count_difference"]);
  assert.deepEqual(result.rows.map(r => [r.lengthM, r.twoLaneLengthM, r.laneTotal, r.laneLeft, r.laneRight, r.medianWidthMm, r.surface]),
    [[120, 240, 4, 1, 3, null, "วัสดุพื้นผิว"], [120, 240, 4, 2, 1, 250, null]]);
});

test("malformed numeric rows and exact duplicates do not enter preview", () => {
  const result = previewRoadnetCsv("row", csv("row", [
    way("0+000", "0+050"), way("0+000", "0+050"), way("0+050", "0+075", "abc", "3", "2"),
  ]), selection);
  assert.equal(result.valid, false);
  assert.deepEqual(result.issues.map(i => i.code), ["duplicate_account_row", "invalid_width"]);
  assert.equal(result.rows.length, 1);
  const r = previewRoadnetCsv("registry", csv("registry", [
    registry("0+000", "0+400"), registry("0+000", "0+400", "different description"),
  ]));
  assert.equal(r.valid, false);
  assert.equal(r.issues[0].code, "duplicate_registry_piece");
});
