import { expect, test } from "@playwright/test";

test("flood line management groups calculation and point editing without changing detour", async ({ page, baseURL, isMobile }) => {
  const origin = new URL(baseURL!).origin;
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route("**/functions/v1/hdms-api", route => route.fulfill({
    json: { floodRoutes: [], detourRoutes: [], highwayLayers: [], offices: [], mapStyles: null },
  }));
  await page.goto(`${process.env.BASE_PATH || ""}/admin/`);
  if (isMobile) await page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true }).tap();
  await expect(page.getByRole("heading", { name: "จัดการเส้น", exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "คำนวณแนวถนน", exact: true }).getByRole("button", { name: "คำนวณเส้นเกาะถนน" })).toBeVisible();
  await expect(page.getByRole("group", { name: "โหมดแก้ไขแนวเส้น" }).getByRole("button", { name: "ดัดเส้นอิสระ" })).toBeVisible();
  await expect(page.getByRole("group", { name: "ดัดแนวเส้น", exact: true }).getByRole("button", { name: "+ เพิ่มจุดดัดเส้น" })).toBeVisible();
  await expect(page.getByRole("group", { name: "ย้อนกลับหรือล้าง" }).getByRole("button", { name: "ล้างข้อมูลทั้งหมด" })).toBeVisible();
  await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  await expect(page.getByRole("heading", { name: "แนวเส้นบนแผนที่", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "จัดการเส้น", exact: true })).toHaveCount(0);
});
