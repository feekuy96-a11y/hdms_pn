import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";

test("GIS route dialogs contain focus and restore it after Escape", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "GIS table keyboard workflow uses desktop layout");
  await page.route("**/functions/v1/hdms-api", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        updatedAt: "2026-11-13T00:00:00.000Z",
        floodRoutes: [], detourRoutes: [], timelineUpdates: [], mitigationProjects: [], offices: [], mapStyles: null,
        systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
        highwayLayers: [{
          layer_id: "MAIN_HIGHWAY", layer_name: "ทางหลวงสายหลัก", is_visible: true, metadata: {},
          geojson_data: { type: "FeatureCollection", features: [{
            type: "Feature",
            properties: { route_no: "42", section_name: "ตอนทดสอบคีย์บอร์ด", km_start: "0+000", km_end: "1+000", lanes: "4" },
            geometry: { type: "LineString", coordinates: [[101.25, 6.87], [101.26, 6.88]] },
          }] },
        }],
      }),
    });
  });

  await page.goto(`${base}/admin/`);
  await page.getByRole("complementary").getByRole("button", { name: /โครงข่ายสายทาง/ }).click();
  const routeRow = page.getByRole("row").filter({ hasText: "ตอนทดสอบคีย์บอร์ด" }).first();
  await expect(routeRow).toBeVisible();
  const settingsButton = routeRow.getByRole("button", { name: "ตั้งค่า" });
  await settingsButton.focus();
  await page.keyboard.press("Enter");
  const settings = page.getByRole("dialog", { name: "ตั้งค่าคุณสมบัติทางวิศวกรรม" });
  await expect(settings).toBeVisible();
  await expect(settings.getByRole("button", { name: "บันทึกคุณสมบัติทางวิศวกรรม" })).toBeVisible();
  await settings.getByRole("button", { name: "บันทึกคุณสมบัติทางวิศวกรรม" }).focus();
  await page.keyboard.press("Tab");
  await expect(settings.getByRole("button", { name: "ปิดหน้าต่างแก้ไขคุณสมบัติ" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await expect(settingsButton).toBeFocused();

  await routeRow.getByText("ตอนทดสอบคีย์บอร์ด").click();
  const details = page.getByRole("dialog", { name: "รายละเอียดสายทาง" });
  await expect(details).toBeVisible();
  await details.getByRole("button", { name: "ลบ", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(details.getByRole("button", { name: "ปิดรายละเอียด" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
});

test("HDMS registry shows recorded metadata without defaulting missing fields", async ({ page }) => {
  const geometry = { type: "LineString", coordinates: [[101.25, 6.87], [101.26, 6.88]] };
  await page.route("**/functions/v1/hdms-api", async route => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        updatedAt: "2026-11-13T00:00:00.000Z",
        floodRoutes: [], detourRoutes: [], timelineUpdates: [], mitigationProjects: [], mapStyles: null,
        offices: [{ office_id: "fixture-office", name: "หน่วยงานตัวเลือกแรก", lat: 6.875, lon: 101.25, is_active: true }],
        systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
        highwayLayers: [{
          layer_id: "MAIN_HIGHWAY", layer_name: "กลุ่ม 999", is_visible: true, metadata: {},
          geojson_data: { type: "FeatureCollection", features: [
            { type: "Feature", properties: { route_code: "0043", section_name: "ข้อมูลที่ระบุ",
              km_start: "0+000", km_end: "1+000", lanes: "3 ช่องจราจร", surface: "ลูกรัง",
              responsible_office: "หน่วยงานที่บันทึก" }, geometry },
            { type: "Feature", properties: { section_name: "ข้อมูลที่ขาด", km_start: "2+000", km_end: "3+000" }, geometry },
          ] },
        }],
      }),
    });
  });

  await page.goto(`${base}/admin/`);
  const sidebar = page.getByRole("complementary");
  const desktopLayout = (await sidebar.count()) > 0;
  if (!desktopLayout) await page.getByText("เครื่องมือและตั้งค่า", { exact: true }).click();
  await (desktopLayout ? sidebar.getByRole("button", { name: /โครงข่ายสายทาง/ })
    : page.getByRole("button", { name: "โครงข่ายสายทาง", exact: true })).click();
  await page.getByRole("button", { name: "ดูสายทางในระบบ" }).click();
  const registry = page.getByRole("region", { name: "สายทางที่บันทึกไว้" });
  await expect(registry.getByRole("heading", { name: "ข้อมูลสายทาง HDMS" })).toBeVisible();
  const known = registry.getByRole("row").filter({ hasText: "ข้อมูลที่ระบุ" });
  await expect(known).toContainText("ทล.0043");
  await expect(known).toContainText("ลูกรัง");
  await expect(known).toContainText("หน่วยงานที่บันทึก");
  const unknown = registry.getByRole("row").filter({ hasText: "ข้อมูลที่ขาด" });
  await expect(unknown).toBeVisible();
  await expect(unknown.getByText("ไม่ระบุ", { exact: true })).toHaveCount(4);
  await expect(unknown).not.toContainText(/999|AC\.|4 ช่องจราจร|หน่วยงานตัวเลือกแรก/);
  // Tap the visible row-number cell; on phones the sticky action column can cover the title.
  await unknown.getByRole("cell").first().click();
  const detail = page.getByRole("dialog", { name: "รายละเอียดสายทาง" });
  await expect(detail.getByText("ไม่ระบุ", { exact: true })).toHaveCount(4);
  await expect(detail).not.toContainText(/AC\.|หน่วยงานตัวเลือกแรก/);
  await detail.getByRole("button", { name: "ปิดรายละเอียด" }).click();
  const search = registry.getByRole("searchbox", { name: "ค้นหาสายทาง" });
  await search.fill("999");
  await expect(unknown).toHaveCount(0);
  await search.fill("0043");
  await expect(known).toHaveCount(1);
  await expect(unknown).toHaveCount(0);
});
