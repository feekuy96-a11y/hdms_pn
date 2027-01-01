import { expect, test } from "@playwright/test";
import type { DetourRoute, FloodRoute } from "../../db/default-data";
import { groupFloodReports } from "../../components/public/FloodReportGroups";

const updatedAt = "2026-11-30T02:00:00.000Z";
const flood = (id: string, side: FloodRoute["road_side"], overrides: Partial<FloodRoute> = {}): FloodRoute => ({
  id, route_no: "43", section_name: "มะพร้าวต้นเดียว - ปูยุดบารู", km_start: "97+127", km_end: "97+252",
  lat_start: 6.86, lon_start: 101.19, lat_end: 6.86, lon_end: 101.21,
  coordinates_json: [[101.19, 6.86], [101.21, 6.86]],
  water_level_cm: 20, traffic_status: "CLOSED", is_active: true, updated_at: updatedAt,
  latest_photo_url: "", road_side: side, district: "หนองจิก", ...overrides,
});

test("group only unambiguous opposite sides of the same kilometer interval", ({ isMobile }) => {
  test.skip(isMobile, "Pure grouping logic does not depend on browser profile");
  const left = flood("left", "LEFT");
  const right = flood("right", "RIGHT", { route_no: "ทล.๐๐๔๓", km_start: "๙๗+๒๕๒", km_end: "๙๗+๑๒๗" });
  const otherNetwork = flood("rural", "RIGHT", { route_no: "ปน.43" });
  const anotherInterval = flood("another", "RIGHT", { km_end: "97+253" });
  const both = flood("both", "BOTH");
  expect(groupFloodReports([right, otherNetwork, left, anotherInterval, both])).toEqual([[left, right], otherNetwork, anotherInterval, both]);
  expect(groupFloodReports([left, anotherInterval])).toEqual([left, anotherInterval]);
  expect(groupFloodReports([left, flood("other-left", "LEFT"), right])).toHaveLength(3);
  const controlledLeft = { ...left, direction_meta: { controlSectionId: "one" } };
  const controlledRight = { ...right, direction_meta: { controlSectionId: "two" } };
  expect(groupFloodReports([controlledLeft, controlledRight])).toEqual([controlledLeft, controlledRight]);
  expect(groupFloodReports([controlledLeft, right])).toEqual([[controlledLeft, right]]);
});

test("citizen can compare opposite sides and open each report; filter never revives a hidden side", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 650 });
  const advice = "=== ทิศทางขาไป ===\nคำแนะนำขาไป\n=== ทิศทางขากลับ ===\nคำแนะนำขากลับ";
  const left = flood("side-left", "LEFT", { water_level_cm: 51, district: "หนองจิก", detour_advice: advice });
  const right = flood("side-right", "RIGHT", { water_level_cm: 31, district: "มายอ", traffic_status: "LIGHT_VEHICLES_ONLY", detour_advice: advice });
  const detour = (floodId: string, lat: number, mode: DetourRoute["direction_mode"]): DetourRoute => ({
    id: `d-${floodId}`, flood_id_ref: floodId, route_name: `ทางเลี่ยง ${floodId}`, direction_mode: mode,
    lat_start: lat, lon_start: 101.19, lat_end: lat, lon_end: 101.21,
    coordinates_json: [[101.19, lat], [101.21, lat]], description: "", is_active: true, updated_at: updatedAt,
  });
  const detours = [detour(left.id, 6.87, "FORWARD_ONLY"), detour(right.id, 6.88, "REVERSE_ONLY")];
  await page.route("**/functions/v1/hdms-api", (route) => {
    if (["getSystemDataAction", "getPublicSystemDataAction"].includes(route.request().postDataJSON()?.action)) {
      return route.fulfill({ json: { updatedAt, highwayLayers: [], offices: [], detourRoutes: detours, timelineUpdates: [],
        mitigationProjects: [], systemSettings: { name: "ระบบทดสอบ", org: "ปัตตานี", phone: "1586" }, floodRoutes: [left, right] } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto((process.env.BASE_PATH || "") + "/");
  if (isMobile) await page.getByRole("navigation", { name: "เมนูประชาชน" })
    .getByRole("button", { name: "เหตุการณ์น้ำท่วม", exact: true }).click();

  const pair = page.getByRole("region", { name: /^เทียบรายงานสองฝั่ง ทล\.43/ });
  await expect(pair).toHaveCount(1);
  await expect(pair.getByRole("heading", { name: /ทล\.43/ })).toHaveCount(1);
  await expect(pair.getByText("กม.97+127 – กม.97+252", { exact: true })).toHaveCount(1);
  await expect(pair).toContainText("หลักกิโลเมตรที่เพิ่มขึ้น");
  const leftSummary = pair.getByRole("button", { name: /ซ้ายทาง.*51 ซม\./ });
  const rightSummary = pair.getByRole("button", { name: /ขวาทาง.*31 ซม\./ });
  await expect(leftSummary).toBeVisible();
  await expect(rightSummary).toBeVisible();
  const dialog = page.getByRole("dialog", { name: /รายละเอียดจุดน้ำท่วม/ });
  const expectDetourDirection = async (sideIndex: 0 | 1, direction: RegExp, origin: string, destination: string) => {
    const route = detours[sideIndex];
    const adviceDirections = dialog.getByRole("group", { name: "ทิศทางคำแนะนำเพิ่มเติมจากเหตุการณ์" });
    await expect(adviceDirections.getByRole("button", { name: direction })).toHaveAttribute("aria-pressed", "true");
    const card = dialog.locator(`[data-detour-card="${route.id}"]`);
    await expect(dialog.locator(`[data-detour-card="${detours[1 - sideIndex].id}"]`)).toHaveCount(0);
    await card.getByRole("button", { name: new RegExp(route.route_name) }).click();
    const link = card.getByRole("link", { name: "นำทางจากฝั่งนี้" });
    await expect(link).toBeVisible();
    const params = new URL((await link.getAttribute("href"))!).searchParams;
    expect(params.get("origin")).toBe(origin);
    expect(params.get("destination")).toBe(destination);
  };
  await pair.getByRole("button", { name: /ดูรายละเอียด ซ้ายทาง/ }).click();
  await expect(dialog).toContainText("หนองจิก");
  await expectDetourDirection(0, /ขาไป/, "6.87,101.19", "6.87,101.21");
  await dialog.getByRole("button", { name: "ปิดรายละเอียด" }).click();
  await rightSummary.click();
  await expect(dialog).toContainText("มายอ");
  await expectDetourDirection(1, /ขากลับ/, "6.88,101.21", "6.88,101.19");
  await dialog.getByRole("button", { name: "ปิดรายละเอียด" }).click();

  await page.getByRole("textbox", { name: "ค้นหาหมายเลขทางหลวงหรือพื้นที่" })
    .or(page.getByRole("searchbox", { name: "ค้นหาหมายเลขทางหลวงหรือพื้นที่" })).fill("มายอ");
  await expect(pair).toHaveCount(0);
  await expect(page.getByRole("button", { name: /31 ซม.*ขวาทาง/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /51 ซม.*ซ้ายทาง/ })).toHaveCount(0);
});
