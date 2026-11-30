import { expect, test } from "@playwright/test";

const report = (id: string, reporter: string, hoursAgo: number) => ({
  id, route_no: "4061", section_name: id, km_start: "31+300", km_end: "32+100",
  lat_start: 6.86, lon_start: 101.19, lat_end: 6.86, lon_end: 101.21,
  coordinates_json: [[101.19, 6.86], [101.21, 6.86]], traffic_status: "WARNING",
  water_level_cm: 35, is_active: true, updated_at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
  district: "มายอ", reporter_name: reporter,
});

test("citizen reads a high-contrast status and report time without repeat warnings or contact buttons", async ({ page, isMobile }) => {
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
  const warningChip = old.locator(".citizen-status-chip").filter({ hasText: "รถเล็กผ่านไม่ได้" });
  await expect(warningChip).toBeVisible();
  await expect(page.locator(".citizen-ui")).toHaveAttribute("data-citizen-theme", "light");
  const contrast = await warningChip.evaluate((chip) => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    const color = (style: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = style;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    };
    const [r, g, b, a] = color(getComputedStyle(chip).backgroundColor);
    const card = color(getComputedStyle(chip.closest("article")!).backgroundColor);
    const backdrop = [r, g, b].map((channel, i) => channel * a / 255 + card[i] * (1 - a / 255));
    const luminance = (channels: number[]) => channels.slice(0, 3)
      .map((v) => v / 255)
      .map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const values = [luminance(color(getComputedStyle(chip).color)), luminance(backdrop)];
    return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
  for (const card of [old, fresh]) {
    await expect(card.locator(".citizen-flood-row-time")).toContainText("รายงานอัปเดต");
    await expect(card.getByText(/เกิน 6 ชม|ควรตรวจสอบก่อนเดินทาง/)).toHaveCount(0);
    await expect(card.getByRole("button", { name: /ติดต่อ/ })).toHaveCount(0);
    const noDetour = card.getByRole("button", { name: "ไม่มีทางเลี่ยง", exact: true });
    await expect(noDetour).toBeVisible();
    await expect(noDetour).toBeDisabled();
    await expect(noDetour).toHaveCSS("font-weight", "700");
  }
  await old.getByRole("button", { name: "ดูรายละเอียด", exact: true }).click();
  const detail = page.getByRole("dialog", { name: /รายละเอียดจุดน้ำท่วม/ });
  await expect(detail.locator(".citizen-incident-update time")).toBeVisible();
  const distance = detail.locator(".citizen-incident-km + .citizen-flood-measured-length");
  await expect(distance).toHaveText("ระยะช่วงน้ำท่วม 800.00 ม.");
  await expect(distance.locator("svg")).toBeVisible();
  await expect(detail.getByText(/เกิน 6 ชม|โปรดตรวจสอบซ้ำ/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  if (isMobile) await page.getByRole("button", { name: "ปิดรายการสายทาง" }).click();
  await page.locator(".doh-map-capsule-pin").first().press("Enter");
  const popupDistance = page.locator(".doh-flood-leaflet-popup .citizen-flood-measured-length");
  await expect(popupDistance).toHaveText("ระยะช่วงน้ำท่วม 800.00 ม.");
  await expect(popupDistance.locator("svg")).toBeVisible();
  await page.locator(".doh-flood-leaflet-popup .leaflet-popup-close-button").press("Enter");
  const contact = page.locator("[data-citizen-contact], [data-citizen-contact-desktop]").filter({ visible: true });
  await contact.click();
  const directory = page.getByRole("dialog", { name: "ติดต่อหน่วยงาน" });
  await expect(directory.getByRole("link", { name: "โทรสายด่วน 1586" })).toHaveAttribute("href", "tel:1586");
  await expect(directory.getByRole("heading", { name: officeName, exact: true })).toHaveCount(1);
});
