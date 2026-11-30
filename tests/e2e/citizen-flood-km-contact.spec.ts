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

test("a highway-qualified kilometer highlights only the requested road", async ({ page, isMobile }) => {
  await page.route("**/functions/v1/hdms-api", (route) => {
    const action = route.request().postDataJSON()?.action;
    if (action === "getPublicSystemDataAction" || action === "getSystemDataAction") return route.fulfill({ json: {
      updatedAt, highwayLayers: [], offices: [], detourRoutes: [], timelineUpdates: [], mitigationProjects: [],
      floodRoutes: [
        fixture("KM-EXACT", "0043", "31+200", "31+400"),
        fixture("KM-SUFFIX", "430", "31+200", "31+400"),
        fixture("KM-PREFIX", "143", "31+200", "31+400"),
        fixture("KM-LOCAL", "ปน.43", "31+200", "31+400"),
        fixture("KM-LOCAL-TRANSFER", "ปน.ถ.43", "31+200", "31+400"),
        fixture("KM-OTHER-STATION", "ทล.43", "39+000", "40+000"),
      ],
    } });
    return route.fulfill({ json: [] });
  });
  await page.goto((process.env.BASE_PATH || "") + "/");
  if (isMobile) await page.getByRole("navigation", { name: "เมนูประชาชน" })
    .getByRole("button", { name: "เหตุการณ์น้ำท่วม", exact: true }).click();
  const search = page.getByRole("textbox", { name: "ค้นหาหมายเลขทางหลวงหรือพื้นที่" })
    .or(page.getByRole("searchbox", { name: "ค้นหาหมายเลขทางหลวงหรือพื้นที่" })).filter({ visible: true });
  const cards = page.locator("article:visible");
  const map = page.locator("[data-hdms-map][data-public-filter-counts]");
  const mapLayers = map.locator("[data-public-layer-opacities]");

  for (const [query, matchingIds] of [
    ["ทล.43 กม.31+300", ["KM-EXACT"]],
    ["ทล.43กม.31+300", ["KM-EXACT"]],
    ["ทล.๔๓กม.๓๑+๓๐๐", ["KM-EXACT"]],
    ["43 31+300", ["KM-EXACT", "KM-LOCAL", "KM-LOCAL-TRANSFER"]],
    ["ปน.43 กม.31+300", ["KM-LOCAL"]],
    ["ปน.ถ.43กม.31+300", ["KM-LOCAL-TRANSFER"]],
    ["31+300", ["KM-EXACT", "KM-SUFFIX", "KM-PREFIX", "KM-LOCAL", "KM-LOCAL-TRANSFER"]],
    ["43", ["KM-EXACT", "KM-SUFFIX", "KM-PREFIX", "KM-LOCAL", "KM-LOCAL-TRANSFER", "KM-OTHER-STATION"]],
  ] as const) {
    await search.fill(query);
    await expect(cards).toHaveCount(matchingIds.length);
    await expect(map).toHaveAttribute("data-public-filter-counts", `flood:${matchingIds.length};detour:0`);
    await expect.poll(() => mapLayers.evaluate((layer) => {
      const snapshot = JSON.parse(layer.getAttribute("data-public-layer-opacities") || "{}");
      return Object.entries(snapshot.floods || {})
        .filter(([, opacity]) => Number(opacity) > 0)
        .map(([id]) => id)
        .sort();
    })).toEqual([...matchingIds].sort());
    for (const id of matchingIds) {
      await expect(cards.filter({ hasText: new RegExp(`ช่วงทดสอบ ${id}(?![A-Z-])`) })).toBeVisible();
    }
  }
});
