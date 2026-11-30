import { expect, test } from "@playwright/test";

const updatedAt = "2026-11-30T02:00:00.000Z";
const fixture = (id: string, routeNo: string, start: string, end: string, isActive = true) => ({
  id, route_no: routeNo, section_name: `ช่วงทดสอบ ${id}`, km_start: start, km_end: end,
  lat_start: 6.86, lon_start: 101.19, lat_end: 6.86, lon_end: 101.21,
  coordinates_json: [[101.19, 6.86], [101.21, 6.86]], traffic_status: "CLOSED",
  water_level_cm: 20, is_active: isActive, updated_at: updatedAt, district: "มายอ",
});

test("first-time citizen can find a kilometer and return from contact without losing results", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 650 });
  let writes = 0;
  await page.route("**/functions/v1/hdms-api", (route) => {
    const action = route.request().postDataJSON()?.action;
    if (action === "getPublicSystemDataAction" || action === "getSystemDataAction") return route.fulfill({ json: {
      updatedAt, highwayLayers: [], offices: [], detourRoutes: [], timelineUpdates: [], mitigationProjects: [],
      systemSettings: { name: "ระบบทดสอบ", org: "ปัตตานี", phone: "1586" },
      floodRoutes: [
        fixture("KM-MAIN", "4061", "31+300", "32+100"),
        fixture("KM-SECOND", "4061", "19+850", "23+000"),
        fixture("KM-OTHER", "42", "32+000", "31+200"),
        fixture("KM-INACTIVE", "4061", "31+000", "33+000", false),
      ],
    } });
    if (typeof action === "string" && /^(add|create|update|save|delete)/i.test(action)) writes++;
    return route.fulfill({ json: [] });
  });
  await page.goto((process.env.BASE_PATH || "") + "/");
  if (isMobile) await page.getByRole("navigation", { name: "เมนูประชาชน" })
    .getByRole("button", { name: "เหตุการณ์น้ำท่วม", exact: true }).click();
  const search = page.getByRole("textbox", { name: "ค้นหาหมายเลขทางหลวงหรือพื้นที่" })
    .or(page.getByRole("searchbox", { name: "ค้นหาหมายเลขทางหลวงหรือพื้นที่" })).filter({ visible: true });
  const cards = page.locator("article:visible");
  const matchingCard = cards.filter({ hasText: "ช่วงทดสอบ KM-MAIN" });
  await search.fill("4061");
  await expect(cards).toHaveCount(2);
  await search.fill("31+300");
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: "ช่วงทดสอบ KM-OTHER" })).toBeVisible();
  await search.fill("ทล.๔๐๖๑ กม. ๓๑ + ๓๐๐");
  await expect(cards).toHaveCount(1);
  await expect(matchingCard).toBeVisible();
  await search.fill("4061 กม.31+800");
  await expect(matchingCard).toBeVisible();
  await search.fill("4061 กม.32+101");
  await expect(cards).toHaveCount(0);
  await search.fill("มายอ");
  await expect(cards).toHaveCount(3);
  await search.fill("4061 กม.31+300");
  await expect(matchingCard).toContainText("ยังไม่มีข้อมูลเส้นทางเลี่ยงสำหรับจุดนี้");
  const contact = matchingCard.getByRole("button", { name: "ติดต่อ", exact: true });
  await contact.click();
  const directory = page.getByRole("dialog", { name: "ติดต่อหน่วยงาน" });
  await expect(directory.getByRole("link", { name: "โทรสายด่วน 1586" })).toHaveAttribute("href", "tel:1586");
  await page.keyboard.press("Escape");
  await expect(directory).toHaveCount(0);
  await expect(search).toHaveValue("4061 กม.31+300");
  await expect(contact).toBeFocused();
  await expect(matchingCard).toBeVisible();
  expect(writes).toBe(0);
});
