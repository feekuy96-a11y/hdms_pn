import { expect, test, type Page } from "@playwright/test";

const base = process.env.BASE_PATH || "";
const name = "ทางเลี่ยงแผนที่ทดสอบ";
const forward = [[101.237, 6.86], [101.258, 6.895], [101.279, 6.86]];
const reverse = [[101.279, 6.86], [101.258, 6.825], [101.237, 6.86]];
const updatedAt = "2026-11-28T12:00:00.000Z";

async function mockRoutes(page: Page, { separateReverse = true, tiles = true } = {}) {
  await page.route(/https:\/\/(?:ms\.longdo\.com|(?:[a-z]+\.)?tile\.openstreetmap\.org)\//, (route) => tiles
    ? route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e4e9df"/><path d="M 0 200 L 256 50" stroke="#c9ad83" stroke-width="6"/></svg>' })
    : route.abort());
  await page.route("**/functions/v1/hdms-api", (route) => route.fulfill({
    json: {
      updatedAt,
      floodRoutes: [], timelineUpdates: [], mitigationProjects: [], highwayLayers: [], offices: [],
      mapStyles: null, systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
      detourRoutes: [{
        id: "D-MAP", flood_id_ref: null, route_name: name, description: "ใช้ทางเลี่ยงทดสอบ",
        direction_mode: "TWO_WAY", is_active: true, updated_at: updatedAt,
        lat_start: 6.86, lon_start: 101.237, lat_end: 6.86, lon_end: 101.279,
        coordinates_json: JSON.stringify(forward),
        reverse_coordinates_json: separateReverse ? JSON.stringify(reverse) : undefined,
      }],
    },
  }));
}

async function openDetails(page: Page, admin: boolean) {
  const width = page.viewportSize()?.width ?? 1280;
  await page.goto(`${base}/${admin ? "admin/" : ""}`);
  if (admin) {
    await page.getByRole("button", { name: "รายการทางเลี่ยง", exact: true }).filter({ visible: true }).first().click();
    if (width < 768) await page.getByRole("button", { name: "รายละเอียด", exact: true }).first().click();
    else await page.getByText(name, { exact: true }).filter({ visible: true }).first().click();
  } else {
    if (width < 1024) {
      await page.getByRole("navigation", { name: "เมนูประชาชน" }).getByRole("button", { name: "เหตุการณ์น้ำท่วม", exact: true }).click();
    }
    await page.locator(".citizen-section-tabs").filter({ visible: true }).getByRole("button", { name: /^ทางเลี่ยง/ }).click();
    const routeList = width < 1024 ? page.getByRole("region", { name: "รายการทางเลี่ยง" }) : page;
    await routeList.getByRole("button", { name: new RegExp(name + ".*ดูเส้นทาง") }).filter({ visible: true }).first().click();
  }
  return page.getByRole("dialog", { name: admin ? "รายละเอียดเส้นทางเลี่ยง" : /คำแนะนำเส้นทางเลี่ยง/ });
}

for (const admin of [true, false]) {
  test(`${admin ? "admin" : "citizen"} detour mini-map uses saved map geometry in both directions`, async ({ page }) => {
    await mockRoutes(page);
    const dialog = await openDetails(page, admin);
    for (const [direction, start, end] of [["A→B", "A", "B"], ["B→A", "B", "A"]] as const) {
      if (start === "B") await dialog.getByRole("button", { name: "ขากลับ B → A", exact: true }).click();
      const panel = dialog.getByRole("region", { name: `ตำแหน่งบนแผนที่ ${direction}` });
      await expect(panel.getByRole("heading")).toHaveText(`ตำแหน่งบนแผนที่ ${direction}`);
      const map = panel.locator('[data-detour-map-state="map"]');
      await expect(map).toBeVisible();
      await expect(map.locator(".leaflet-tile-loaded").filter({ visible: true }).first()).toBeVisible();
      await expect(map.locator(".doh-position-minimap-pin")).toHaveText([start, end]);

      // B still denotes the east endpoint. The reverse route bends south while
      // the outward route bends north; a reversed copy of the outward path fails.
      await expect.poll(() => map.evaluate((node, label) => {
        const [a, b] = Array.from(node.querySelectorAll(".doh-position-minimap-pin"), (marker) => marker.getBoundingClientRect());
        const path = node.querySelector(".leaflet-overlay-pane path")?.getBoundingClientRect();
        if (!a || !b || !path) return false;
        const pinY = (a.top + b.top + a.height) / 2;
        const leftToRight = label === "A" ? a.left < b.left : a.left > b.left;
        return leftToRight && (label === "A" ? pinY - path.top > 20 : path.bottom - pinY > 20);
      }, start)).toBe(true);
    }
    await dialog.getByRole("button", { name: "ขาไป A → B", exact: true }).click();
    await expect(dialog.getByRole("region", { name: "ตำแหน่งบนแผนที่ A→B" }).locator('[data-detour-map-state="map"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
}

test("detour outline stays readable when background tiles fail and reverse path is shared", async ({ page }) => {
  await mockRoutes(page, { separateReverse: false, tiles: false });
  if ((page.viewportSize()?.width ?? 1280) < 768) await page.setViewportSize({ width: 360, height: 720 });
  const dialog = await openDetails(page, true);
  await dialog.getByRole("button", { name: "ขากลับ B → A", exact: true }).click();
  const panel = dialog.getByRole("region", { name: "ตำแหน่งบนแผนที่ B→A" });
  await expect(panel.getByText("ไม่มีแนวขากลับแยก แสดงแนวเดียวกับขาไปในทิศย้อนกลับ")).toBeVisible();
  await expect(panel.getByText(/แสดงเฉพาะแนวเส้น/)).toBeVisible();
  await expect(panel.locator('[data-detour-map-state="outline"] svg text')).toHaveText(["B", "A"]);
  await expect(panel.locator('[data-detour-map-state="map"]')).toHaveCount(0);
});
