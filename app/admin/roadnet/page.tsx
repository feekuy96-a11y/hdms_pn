"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { previewRoadnetCsv } from "@/tools/roadnet-registry/roadnet-csv.mjs";

const kinds = { registry: "ทะเบียนสายทาง", pavement: "บัญชีลักษณะผิวทาง", row: "บัญชีเขตทาง" } as const;
type Kind = keyof typeof kinds;
type Piece = {
  districtCode: string;
  roadNo: string;
  csNo: string;
  startMm: number;
  endMm: number;
  sourceStart: string;
  sourceEnd: string;
};
type Notice = { code: string; row: number; relatedRow?: number; severity: string };
type Summary = { valid: boolean; accepted: number; errors: number; warnings: number; issues: Notice[]; examples: string[] };
const maxFileBytes = 8 * 1024 * 1024;
const maxChoices = 200;
const maxIssues = 20;
const field = "w-full min-w-0 rounded-lg border border-slate-500 bg-slate-900 p-2 text-sm text-white";
const issueLabels: Record<string, string> = {
  file_read_error: "อ่านไฟล์ไม่ได้",
  file_size_or_type: "ไฟล์ต้องมีขนาดไม่เกิน 8 MB",
  invalid_utf8: "ไฟล์ต้องใช้การเข้ารหัส UTF-8",
  invalid_character: "พบอักขระที่ไม่รองรับ",
  malformed_csv: "รูปแบบ CSV ไม่สมบูรณ์",
  too_many_columns: "มีคอลัมน์เกินจำนวนที่รองรับ",
  too_many_records: "มีรายการเกินจำนวนที่รองรับ",
  selection_required: "เลือกตอนควบคุมและช่วง กม. จากทะเบียนก่อน",
  header_mismatch: "หัวตารางไม่ตรงกับชนิดไฟล์ที่เลือก",
  column_count: "จำนวนคอลัมน์ไม่ตรงกับหัวตาราง",
  no_data_records: "ไม่พบแถวข้อมูล",
  invalid_registry_identity_or_span: "รหัสทะเบียนหรือช่วง กม. ไม่ถูกต้อง",
  invalid_account_span: "ช่วง กม. ไม่ถูกต้อง",
  outside_selected_piece: "ช่วง กม. อยู่นอกช่วงที่เลือก",
  invalid_length: "รูปแบบระยะทางไม่ถูกต้อง",
  invalid_width: "รูปแบบความกว้างไม่ถูกต้อง",
  invalid_lane_count: "จำนวนช่องจราจรไม่ถูกต้อง",
  duplicate_registry_piece: "ช่วงทะเบียนซ้ำ",
  duplicate_account_row: "รายการซ้ำ",
  overlapping_span: "ช่วง กม. ซ้อนกับอีกแถว",
  length_difference: "ระยะทางไม่ตรงกับผลต่างหลัก กม.",
  width_difference: "ความกว้างรวมไม่เท่ากับซ้ายและขวารวมกัน",
  lane_count_difference: "จำนวนช่องรวมไม่เท่ากับซ้ายและขวารวมกัน",
};

function pieceKey(piece: Piece) {
  return [piece.districtCode, piece.roadNo, piece.csNo, piece.startMm, piece.endMm].join(":");
}

function pieceLabel(piece: Piece) {
  return "แขวง " + piece.districtCode + " · ทล." + piece.roadNo + " · ตอน " + piece.csNo
    + " · กม. " + piece.sourceStart + "–" + piece.sourceEnd;
}

function pavementPreviewLabel(row: {
  sourceStart: string;
  sourceEnd: string;
  lengthM?: number | null;
  twoLaneLengthM?: number | null;
  laneTotal?: number | null;
  laneLeft?: number | null;
  laneRight?: number | null;
  medianWidthMm?: number | null;
}) {
  const measured = (value: number | null | undefined, divisor: number, unit: string) =>
    value == null ? "–" : value / divisor + " " + unit;
  return "กม. " + row.sourceStart + "–" + row.sourceEnd
    + " · ระยะทาง " + measured(row.lengthM, 1_000, "กม.")
    + " · เทียบ 2 ช่อง " + measured(row.twoLaneLengthM, 1_000, "กม.")
    + " · ช่องรวม " + (row.laneTotal ?? "–") + " · ซ้าย " + (row.laneLeft ?? "–") + " · ขวา " + (row.laneRight ?? "–")
    + " · กว้างฉนวนกั้นกลาง " + measured(row.medianWidthMm, 1_000, "ม.");
}

export default function RoadnetCsvPreviewPage() {
  const [visible, setVisible] = useState(false);
  const [kind, setKind] = useState<Kind>("registry");
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [filter, setFilter] = useState("");
  const [selectedKey, setSelectedKey] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  // Visibility only. The page has no permissions or network/write path.
  useEffect(() => {
    setVisible(new URLSearchParams(window.location.search).get("preview") === "csv");
  }, []);

  const filteredPieces = useMemo(() => {
    const query = filter.trim();
    return (query ? pieces.filter(piece => pieceLabel(piece).includes(query)) : pieces).slice(0, maxChoices);
  }, [pieces, filter]);
  const selected = filteredPieces.find(piece => pieceKey(piece) === selectedKey);

  function clearPreview() {
    request.current += 1;
    setSummary(null);
    setBusy(false);
  }

  async function readFile(file?: File) {
    clearPreview();
    if (kind === "registry") {
      setPieces([]);
      setSelectedKey("");
      setFilter("");
    }
    if (!file || (kind !== "registry" && !selected)) return;
    const version = request.current;
    setBusy(true);
    const fail = (code: string) => setSummary({
      valid: false, accepted: 0, errors: 1, warnings: 0, issues: [{ code, row: 0, severity: "error" }], examples: [],
    });
    try {
      if (file.size > maxFileBytes) {
        fail("file_size_or_type");
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (request.current !== version) return;
      const result = previewRoadnetCsv(kind, bytes, selected);
      const errors = result.issues.filter(issue => issue.severity === "error").length;
      setSummary({
        valid: result.valid, accepted: result.rows.length, errors, warnings: result.issues.length - errors,
        issues: result.issues.slice(0, maxIssues),
        examples: result.valid ? result.rows.slice(0, 3).map(row => {
          if (kind === "pavement") return pavementPreviewLabel(row);
          const { section, sourceStart, sourceEnd } = row;
          return kind === "registry" ? pieceLabel({ ...section, sourceStart, sourceEnd }) : "กม. " + sourceStart + "–" + sourceEnd;
        }) : [],
      });
      if (kind === "registry" && result.valid) {
        setPieces(result.rows.map(({ section, sourceStart, sourceEnd }) => ({ ...section, sourceStart, sourceEnd })));
      }
    } catch {
      if (request.current === version) fail("file_read_error");
    } finally {
      if (request.current === version) setBusy(false);
    }
  }

  if (!visible) return <main className="p-4"><p>หน้าตรวจไฟล์ไม่ได้เปิดจากทางเข้าที่กำหนด</p></main>;

  return (
    <main className="mx-auto flex w-full max-w-xl min-w-0 flex-col gap-4 p-4">
      <header>
        <h1 className="text-xl font-semibold">ตรวจไฟล์ Roadnet3</h1>
        <p className="mt-1 text-sm">ตรวจจากไฟล์บนอุปกรณ์นี้เท่านั้น ไม่ส่งไฟล์และไม่บันทึกลงระบบ</p>
      </header>
      <label className="grid gap-1">
        <span>ประเภทไฟล์</span>
        <select className={field} value={kind} onChange={event => {
          clearPreview();
          setKind(event.target.value as Kind);
          setSelectedKey("");
          setFilter("");
        }}>
          {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {kind !== "registry" && <>
        <p className="text-sm">ไฟล์รายละเอียดไม่ระบุสายทาง ให้เลือกช่วง กม. ที่ส่งออกไฟล์ด้วยตัวเองก่อนตรวจ</p>
        {pieces.length ? <>
          {pieces.length > maxChoices && <label className="grid gap-1">
            <span>กรองรายการช่วงสายทาง</span>
            <input className={field} value={filter} onChange={event => {
              clearPreview();
              setFilter(event.target.value);
              setSelectedKey("");
            }} />
          </label>}
          <label className="grid gap-1">
            <span>ช่วงสายทางจากทะเบียน</span>
            <select className={field} value={selectedKey} onChange={event => {
              clearPreview();
              setSelectedKey(event.target.value);
            }}>
              <option value="">เลือกแขวง สายทาง ตอน และช่วง กม.</option>
              {filteredPieces.map(piece => <option key={pieceKey(piece)} value={pieceKey(piece)}>{pieceLabel(piece)}</option>)}
            </select>
          </label>
        </> : <p>เลือกและตรวจไฟล์ทะเบียนสายทางให้ผ่านก่อน</p>}
      </>}
      <label className="grid gap-1">
        <span>เลือกไฟล์ CSV</span>
        <input key={kind + ":" + selectedKey} className={field} type="file" accept=".csv,text/csv"
          disabled={kind !== "registry" && !selected}
          onChange={event => { void readFile(event.currentTarget.files?.[0]); }} />
      </label>
      {busy && <p role="status">กำลังอ่านไฟล์</p>}
      {summary && <section aria-label="ผลตรวจไฟล์" className="grid gap-2 break-words rounded-xl border border-slate-500 p-3">
        <p role="status">{summary.valid ? "ตรวจรูปแบบและช่วง กม. ผ่าน" : "พบข้อผิดพลาด ยังไม่ใช้ชุดข้อมูลนี้"}</p>
        <p>แถวที่อ่านได้ {summary.accepted} · ข้อผิดพลาด {summary.errors} · ข้อสังเกต {summary.warnings}</p>
        {summary.examples.length > 0 && <ul aria-label="ช่วง กม. ที่อ่านได้" className="list-inside list-disc text-sm">
          {summary.examples.map((label, index) => <li key={index}>{label}</li>)}
        </ul>}
        {kind === "pavement" && summary.valid && <p className="text-sm">
          CSV มีคอลัมน์ Eq เดียวและไม่ระบุชนิดผิวแยกตามช่องจราจร เทียบกับฟอร์ม Roadnet3 ได้เฉพาะค่าที่อยู่ในไฟล์
        </p>}
        {summary.issues.length > 0 && <ul className="list-inside list-disc text-sm">
          {summary.issues.map((issue, index) => <li key={index}>
            {issue.row > 0 && "แถว " + issue.row + ": "}{issueLabels[issue.code] ?? issue.code}
            {issue.relatedRow !== undefined && " (แถว " + issue.relatedRow + ")"}
          </li>)}
        </ul>}
        {summary.errors + summary.warnings > maxIssues && <p className="text-sm">แสดง {maxIssues} รายการแรก</p>}
      </section>}
    </main>
  );
}
