import { expect, test } from "@playwright/test";
import type { SplitDetourRecord } from "../../lib/split-detour-api";

test("local split form reads, saves just one direction and reopens without a password", async ({ page, isMobile, baseURL }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_SAVE !== "1" || new URL(baseURL!).hostname !== "127.0.0.1",
    "This integration case runs against the explicit owner-only fixture deployment");
  const local = new URL(baseURL!).origin;
  const detour = {
    id: "D-SPLIT-FIXTURE", route_name: "ทางเลี่ยงจำลอง", direction_mode: "TWO_WAY",
    lat_start: 6.8, lon_start: 101.2, lat_end: 6.9, lon_end: 101.3, is_active: true,
    coordinates_json: [[101.2,6.8], [101.3,6.9]], reverse_coordinates_json: [[101.31,6.91], [101.21,6.81]],
    detour_meta: { carriageway_type: "ASYMMETRIC_DETOUR" },
  };
  const all: SplitDetourRecord = { revision: 7, details: {
    ab: { start: { coord: [101.2,6.8], caption: "A ขาไป", url: "https://fake-media.test/ab-start" }, end: { coord: [101.3,6.9], caption: "B ขาไป", url: "https://fake-media.test/ab-end" }, line: [[101.2,6.8], [101.3,6.9]] },
    ba: { start: { coord: [101.31,6.91], caption: "B ขากลับ", url: "https://fake-media.test/ba-start" }, end: { coord: [101.21,6.81], caption: "A ขากลับ", url: "https://fake-media.test/ba-end" }, line: [[101.31,6.91], [101.21,6.81]] },
  } };
  const calls: object[] = [];
  await page.route("**/*", r => new URL(r.request().url()).origin === local ? r.continue() : r.abort());
  await page.route(/\/functions\/v1\/hdms-api\/?$/, r => r.fulfill({ json: {
    updatedAt: "2026-11-26T07:00:00.000Z", floodRoutes: [], detourRoutes: [detour], highwayLayers: [], offices: [],
    timelineUpdates: [], mitigationProjects: [], systemSettings: { name: "ทดสอบ", org: "ทดสอบ", phone: "1586" },
  } }));
  await page.route("**/api/local-split-detour/", async r => {
    const req = r.request();
    const payload = req.postDataJSON();
    calls.push(payload);
    expect(req.headers()["x-hdms-local"]).toBe("1");
    expect(req.headers()["x-hdms-staff-code"]).toBeUndefined();
    expect(payload.detourId).toBe(detour.id);
    if (payload.action === "save") {
      expect(payload.direction).toBe("ba");
      expect(payload.expectedRevision).toBe(7);
      expect(payload.details.start).toMatchObject({ coord: [101.31,6.91], caption: "B ขากลับแก้แล้ว", keepPhoto: true });
      expect(payload.details.end).toMatchObject({ coord: [101.21,6.81], caption: "A ขากลับ", keepPhoto: true });
      expect(payload.details).not.toHaveProperty("ab");
      expect(payload.details.roadSide).toBe("right");
      all.details.ba!.roadSide = payload.details.roadSide;
      all.details.ba!.start.caption = payload.details.start.caption;
      all.revision++;
    }
    await r.fulfill({ json: all });
  });
  await page.goto(`${process.env.BASE_PATH ?? ""}/admin/`);
  if (isMobile) await page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" })
    .getByRole("button", { name: "รายการทางเลี่ยง", exact: true }).tap();
  else await page.getByRole("complementary").getByRole("button", { name: /รายการทางเลี่ยง/ }).click();
  await page.getByRole("button", { name: "แก้ไข", exact: true }).first().click();
  await page.getByRole("button", { name: "เปิดเครื่องมือวาดแผนที่" }).click();
  const formTab = page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true });
  if (isMobile && await formTab.isVisible()) await formTab.tap();
  const region = page.getByRole("region", { name: "บันทึกจุดทางเลี่ยงแยกฝั่ง" });
  await region.getByRole("button", { name: "เปิดฟอร์มแยกฝั่ง" }).click();
  await expect(region.locator("input[type=password]")).toHaveCount(0);
  const side = region.getByLabel(/ฝั่งถนนจริงของทิศ/);
  await side.selectOption("left");
  await region.getByRole("button", { name: "ขวาทาง · B → A" }).click();
  const b = region.getByLabel("คำบรรยายต้นทาง B");
  await expect(b).toHaveValue("B ขากลับ");
  await b.fill("B ขากลับแก้แล้ว");
  await region.getByRole("button", { name: "บันทึกทิศ B → A" }).click();
  await expect(region.getByRole("status").filter({ hasText: "บันทึกทิศ B → A แล้ว" })).toBeVisible();
  await region.getByRole("button", { name: "ปิดฟอร์มแยกฝั่ง" }).click();
  await region.getByRole("button", { name: "เปิดฟอร์มแยกฝั่ง" }).click();
  await expect(side).toHaveValue("left");
  await region.getByRole("button", { name: "ซ้ายทาง · A → B" }).click();
  await expect(region.getByLabel("คำบรรยายต้นทาง A")).toHaveValue("A ขาไป");
  expect(calls).toHaveLength(3);
});
