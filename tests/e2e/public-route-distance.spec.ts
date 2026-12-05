import { expect, test } from "@playwright/test";
import { cleanPublicDetourAdvice } from "../../lib/public-detour-guidance";
import { getDetourTimelinePresentation } from "../../lib/detour-presentation";
import { formatPublicRouteDistance, publicFloodAffectedDistance } from "../../lib/public-route-distance";

test("public distance keeps measured meters and kilometers without fabricating missing lengths", () => {
  const advice = cleanPublicDetourAdvice([
    "1. จุดเริ่มต้น: กม. 31+300",
    "2. เลี้ยวซ้าย: เข้าทางเลี่ยง (ระยะทาง ๕ กิโลเมตร)",
    "3. เลี้ยวขวา: แยกถัดไป ระยะทาง 350 เมตร",
    "4. ตรงไป: ค่าระยะเก่าจากเครื่อง (ระยะทาง 1 ม.)",
    "5. ตรงไป: ไม่ระบุระยะ",
    "6. จุดสิ้นสุด: กลับเข้าทางหลวง",
  ].join("\n"));
  const guide = getDetourTimelinePresentation(advice, 5350);
  expect(guide.steps.map(step => step.badge)).toEqual(["กม. 31+300", "5.00 กม.", "350.00 ม.", "", "", ""]);
  expect(formatPublicRouteDistance(guide.totalDistanceKm * 1000)).toBe("5.35 กม.");
  expect(formatPublicRouteDistance(350)).toBe("350.00 ม.");
  expect(formatPublicRouteDistance(0)).toBeNull();
  expect(publicFloodAffectedDistance({ km_start: "กม.๓๑+๓๐๐", km_end: "32+100", coordinates_json: [] })).toBe("800.00 ม.");
  expect(publicFloodAffectedDistance({ km_start: "33+300", km_end: "31+300", coordinates_json: [] })).toBe("2.00 กม.");
  expect(publicFloodAffectedDistance({ km_start: "", km_end: "-", coordinates_json: [] })).toBeNull();
});

test("flood distance rounds only after choosing display units", () => {
  const coordinates_json: [number, number][] = [[101.25, 6.85], [101.25, 6.85003]];
  expect(publicFloodAffectedDistance({ km_start: "", km_end: "", coordinates_json })).toBe("3.34 ม.");
  expect(publicFloodAffectedDistance({
    km_start: "", km_end: "",
    coordinates_json: JSON.stringify([[101.25, 6.85], [101.25, 6.8506], [101.25, 6.8512]]),
  })).toBe("133.43 ม.");
  expect(publicFloodAffectedDistance({ km_start: "31+300", km_end: "31+500", coordinates_json })).toBe("200.00 ม.");
});

test("detour endpoint stations render once without turning measured lengths into stations", () => {
  const advice = [
    "1. จุดเริ่มต้น: บริเวณจุดกลับรถ ทล.42 ที่ กม.103+200",
    "2. ตรงไป: ตามเส้นทางเบี่ยง (ระยะทาง 2.50 กม.)",
    "3. จุดสิ้นสุด: บรรจบ ทล.42 (กม.104+850) สัญจรได้ตามปกติ",
  ].join("\n");
  const timeline = getDetourTimelinePresentation(advice, 3000);
  expect(timeline.steps.map(({ detail, badge }) => ({ detail, badge }))).toEqual([
    { detail: "บริเวณจุดกลับรถ ทล.42", badge: "กม. 103+200" },
    { detail: "ตามเส้นทางเบี่ยง", badge: "2.50 กม." },
    { detail: "บรรจบ ทล.42 สัญจรได้ตามปกติ", badge: "กม. 104+850" },
  ]);
  expect(getDetourTimelinePresentation("1. จุด A\n2. จุด B").steps.map(step => step.badge)).toEqual(["", ""]);
  expect(getDetourTimelinePresentation("").steps.map(step => step.badge)).toEqual(["", ""]);
  expect(getDetourTimelinePresentation("1. จุดเริ่มต้น: ถนนหลัก\n2. ถึงจุดบรรจบ ทล.42").steps.map(step => step.badge))
    .toEqual(["", ""]);
});

test("only unambiguous endpoint station notation becomes a badge", () => {
  const guide = getDetourTimelinePresentation([
    "1. จุดเริ่มต้น: (กม.0+000)",
    "2. ตรงไป: ผ่านป้าย กม.103+200",
    "3. จุดสิ้นสุด: ระหว่าง กม.104+200 ถึง กม.104+850",
  ].join("\n"));
  expect(guide.steps.map(({ detail, badge }) => ({ detail, badge }))).toEqual([
    { detail: "", badge: "กม. 0+000" },
    { detail: "ผ่านป้าย กม.103+200", badge: "" },
    { detail: "ระหว่าง กม.104+200 ถึง กม.104+850", badge: "" },
  ]);
});
