import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";
const now = "2026-11-30T12:00:00.000Z";
const flood = {
  id: "F-43", route_no: "43", section_name: "บ้านหนึ่ง", km_start: "31+200", km_end: "31+500",
  lat_start: 6.88, lon_start: 101.19, lat_end: 6.89, lon_end: 101.20,
  coordinates_json: [[101.19, 6.88], [101.20, 6.89]], water_level_cm: 20,
  traffic_status: "CLOSED", is_active: true, updated_at: now, direction_meta: { eventId: "E43" },
};
const floodRoutes = [flood, { ...flood, id: "F-43-R", section_name: "บ้านหนึ่ง ฝั่งขวา" },
  { ...flood, id: "F-42", route_no: "42", section_name: "บ้านสอง", direction_meta: { eventId: "E42" } }];

test("mobile map opens the existing road search and returns focus after closing", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile-only map entry");
  await page.route("**/functions/v1/hdms-api", (route) => route.fulfill({ json: payload() }));
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(base + "/");
  const map = page.getByRole("complementary", { name: "สรุปสถานการณ์บนแผนที่" });
  const searchButton = map.getByRole("button", { name: "ค้นหาถนน" });
  await expect(searchButton).toBeInViewport();
  await searchButton.click();
  const sheet = page.getByRole("dialog", { name: "รายการสายทางและจุดเฝ้าระวัง" });
  const search = sheet.getByRole("searchbox", { name: "ค้นหาหมายเลขทางหลวงหรือพื้นที่" });
  await expect(search).toBeFocused();
  await expect(search).toBeInViewport();
  await expect(search).toHaveAttribute("placeholder", /ทล\.4061.*31\+300/);
  await sheet.getByRole("button", { name: "ปิดรายการสายทาง" }).click();
  await expect(searchButton).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("list counts reports rather than map points; clearing the query preserves the road filter", async ({ page, isMobile }) => {
  await page.route("**/functions/v1/hdms-api", (route) => route.fulfill({ json: payload() }));
  await page.goto(base + "/");
  const map = page.getByRole("complementary", { name: "สรุปสถานการณ์บนแผนที่" });
  const points = map.getByRole("button", { name: "น้ำท่วม 2 จุด", exact: true });
  await points.click();
  await expect(map).toContainText("นับจุดบนแผนที่ รายงานจุดเดียวกันอาจมีหลายรายการ");
  await points.click();
  const cta = map.getByRole("button", { name: "ค้นหาถนน" });
  await cta.click();
  const filters = page.getByRole("group", { name: "ตัวกรองรายการหน้าประชาชน" });
  const summary = filters.getByRole("status");
  const search = filters.getByLabel("ค้นหาหมายเลขทางหลวงหรือพื้นที่");
  await expect(search).toBeFocused();
  await expect(summary).toHaveText("พบ 3 รายงานน้ำท่วม");
  if (isMobile) {
    await filters.getByRole("combobox", { name: "สายทาง" }).click();
    await filters.getByRole("option", { name: /ทล\.43/ }).click();
  } else {
    await filters.getByRole("button", { name: /ทล\.43/ }).click();
  }
  await expect(summary).toHaveText("พบ 2 รายงานน้ำท่วม");
  await search.fill("ไม่มีตรงกัน987654");
  await expect(summary).toHaveText("พบ 0 รายงานน้ำท่วม");
  await expect(page.getByText(/ไม่พบรายงาน ไม่ได้แปลว่าถนนผ่านได้/).filter({ visible: true })).toBeVisible();
  await page.getByRole("button", { name: "ล้างคำค้น", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(summary).toHaveText("พบ 2 รายงานน้ำท่วม");
  await expect(filters.getByRole("button", { name: "ล้างตัวกรองทั้งหมด", exact: true })).toBeVisible();
});

function payload() {
  return {
    updatedAt: now, floodRoutes, detourRoutes: [],
    eventSegments: [{ flood_id: "F-43", event_id: "EV-43" }, { flood_id: "F-43-R", event_id: "EV-43" }, { flood_id: "F-42", event_id: "EV-42" }],
    timelineUpdates: [], mitigationProjects: [], highwayLayers: [], offices: [], mapStyles: null, systemSettings: null,
  };
}
