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
