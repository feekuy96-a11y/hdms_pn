import { expect, test } from "@playwright/test";

const report = (id: string, reporter: string, hoursAgo: number) => ({
  id, route_no: "4061", section_name: id, km_start: "31+300", km_end: "32+100",
  lat_start: 6.86, lon_start: 101.19, lat_end: 6.86, lon_end: 101.21,
  coordinates_json: [[101.19, 6.86], [101.21, 6.86]], traffic_status: "CLOSED",
  water_level_cm: 20, is_active: true, updated_at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
  district: "มายอ", reporter_name: reporter,
});

test("citizen sees report aging without losing status and gets the named reporting office first", async ({ page, isMobile }) => {
  const officeName = "หมวดทางหลวงปะนาเระ";
  const payload = {
    updatedAt: new Date().toISOString(), highwayLayers: [], detourRoutes: [], timelineUpdates: [], mitigationProjects: [],
    offices: [
      { id: "office-1", name: officeName, type: "SUBDIVISION", is_active: true, address: "ที่อยู่ทดสอบ", phone: "073-499024", lat: 6.86, lon: 101.19 },
      { id: "office-2", name: "หมวดทางหลวงสายบุรี", type: "SUBDIVISION", is_active: true, address: "ที่อยู่ทดสอบ", phone: "073-719796", lat: 6.70, lon: 101.60 },
    ],
    systemSettings: { name: "ระบบทดสอบ", org: "ปัตตานี", phone: "1586" },
    floodRoutes: [report("รายงานเก่า", officeName, 8), report("รายงานใหม่", "เจ้าหน้าที่ทดสอบ", 1)],
  };
  await page.route("**/functions/v1/hdms-api", (route) => route.fulfill({ json: payload }));
  await page.goto((process.env.BASE_PATH || "") + "/");
  if (isMobile) await page.getByRole("navigation", { name: "เมนูประชาชน" })
    .getByRole("button", { name: "เหตุการณ์น้ำท่วม", exact: true }).click();
  const old = page.locator("article:visible").filter({ hasText: "รายงานเก่า" });
  const fresh = page.locator("article:visible").filter({ hasText: "รายงานใหม่" });
  await expect(old).toContainText("ผ่านไม่ได้");
  await expect(old).toContainText("รายงานเกิน 6 ชม. ควรตรวจสอบก่อนเดินทาง");
  await expect(fresh).not.toContainText("ควรตรวจสอบก่อนเดินทาง");
  const contact = old.getByRole("button", { name: "ติดต่อ", exact: true });
  await contact.click();
  const directory = page.getByRole("dialog", { name: "ติดต่อหน่วยงาน" });
  const priority = directory.getByRole("region", { name: "หน่วยงานที่ระบุในรายงานจุดนี้" });
  await expect(priority.getByRole("link", { name: "โทรสอบถาม " + officeName })).toHaveAttribute("href", "tel:073499024");
  await expect(directory.getByRole("link", { name: "โทรสายด่วน 1586" })).toHaveAttribute("href", "tel:1586");
  await expect(directory.getByRole("heading", { name: officeName, exact: true })).toHaveCount(1);
  await directory.getByRole("button", { name: "ปิดหน้าติดต่อ" }).click();
  await expect(contact).toBeFocused();
  await fresh.getByRole("button", { name: "ติดต่อ", exact: true }).click();
  await expect(priority).toHaveCount(0);
  await expect(directory.getByRole("link", { name: "โทรสายด่วน 1586" })).toBeVisible();
});
