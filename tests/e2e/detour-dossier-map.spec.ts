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
        id: "D-MAP", flood_id_ref: null, route_name: name, description: "=== ทิศทางขาไป: จุด A → จุด B ===\n1. จุดเริ่มต้น: บริเวณ บริเวณ ทล.42\n2. ตรงไป ทางหลวงชนบท ปน.2016 (ระยะทาง 1 ม.)\n3. จุดสิ้นสุด: บรรจบ ทล.4061\n=== ทิศทางขากลับ: จุด B → จุด A ===\n1. จุดเริ่มต้น: บริเวณ ทล.4061\n2. ตรงไป ทางหลวงชนบท ปน.2016 (ระยะทาง 1 ม.)\n3. จุดสิ้นสุด: บรรจบ ทล.42",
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
      if (start === "B") await dialog.getByRole("button", { name: admin ? "ขากลับ B → A" : "จาก ทล.4061 ไป ทล.42", exact: true }).click();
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
    await dialog.getByRole("button", { name: admin ? "ขาไป A → B" : "จาก ทล.42 ไป ทล.4061", exact: true }).click();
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

test("citizen requires a named direction before navigation and omits unsupported step lengths", async ({ page }) => {
  await mockRoutes(page);
  const dialog = await openDetails(page, false);
  const maps = dialog.getByRole("link", { name: /^ดูบน Google Map(?: |$)/ });
  const forward = dialog.getByRole("button", { name: "จาก ทล.42 ไป ทล.4061", exact: true });
  const reverse = dialog.getByRole("button", { name: "จาก ทล.4061 ไป ทล.42", exact: true });
  await expect(forward).toHaveAttribute("aria-pressed", "false");
  await expect(maps).toHaveCount(0);
  const instructions = dialog.getByRole("region", { name: "คำแนะนำเส้นทาง", exact: true });
  await expect(instructions).toContainText("ตรงไป");
  await expect(instructions.getByText("เวลาเดินทาง", { exact: true })).toBeVisible();
  await expect(instructions).not.toContainText(/===|บริเวณ บริเวณ|ระยะทาง 1 ม\./);
  await expect(instructions).toContainText(/ระยะทางรวม\s*\d+[.]\d+ กม\./);
  for (const [button, origin, destination] of [
    [forward, "6.86,101.237", "6.86,101.279"],
    [reverse, "6.86,101.279", "6.86,101.237"],
  ] as const) {
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(maps).toHaveCount(1);
    const url = new URL((await maps.getAttribute("href"))!);
    expect(url.searchParams.get("origin")).toBe(origin);
    expect(url.searchParams.get("destination")).toBe(destination);
  }
});

test("citizen generic detour marker and line both start with active A to B navigation", async ({ page, isMobile }) => {
  await mockRoutes(page);
  await page.addInitScript(() => {
    const urls: string[] = [];
    Object.assign(window, { __detourMapsUrls: urls });
    window.open = (url) => { urls.push(String(url)); return null; };
  });
  await page.goto(`${base}/`);
  const marker = page.locator(".doh-detour-symbol").first();
  await expect(marker).toBeVisible();
  const popup = page.locator(".doh-detour-popup");
  const maps = popup.getByRole("button", { name: /^ดูบน Google Map(?: |$)/ });
  const forwardLabel = "จาก ทล.42 ไป ทล.4061";
  const reverseLabel = "จาก ทล.4061 ไป ทล.42";
  const checkNavigation = async (title: string, origin: string, destination: string) => {
    await expect(popup.getByRole("button", { name: title, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(maps).toBeEnabled();
    await expect(maps).toContainText(title);
    await maps.click();
    const openedUrl = await page.evaluate(() =>
      (window as Window & { __detourMapsUrls?: string[] }).__detourMapsUrls?.pop()
    );
    const url = new URL(openedUrl!);
    expect(url.searchParams.get("origin")).toBe(origin);
    expect(url.searchParams.get("destination")).toBe(destination);
  };

  await marker.press("Enter");
  const forwardToggle = popup.getByRole("button", { name: forwardLabel, exact: true });
  const reverseToggle = popup.getByRole("button", { name: reverseLabel, exact: true });
  await expect(forwardToggle.locator("small")).toHaveText("จาก ทล. 42 ไป ทล. 4061");
  await expect(forwardToggle).toContainText("A ไป B");
  await expect(reverseToggle.locator("small")).toHaveText("จาก ทล. 4061 ไป ทล. 42");
  await expect(reverseToggle).toContainText("B ไป A");
  await checkNavigation(forwardLabel, "6.86,101.237", "6.86,101.279");
  await popup.getByRole("button", { name: reverseLabel, exact: true }).click();
  await checkNavigation(reverseLabel, "6.86,101.279", "6.86,101.237");
  await page.locator(".leaflet-popup-close-button").click();
  await expect(popup).toHaveCount(0);

  // Leaflet renders detour polylines on Canvas. Target a point on the real
  // line away from its marker, using the public map's initial zoom projection.
  if (!isMobile) {
    const mapBounds = (await page.locator("[data-hdms-map]").first().boundingBox())!;
    await page.mouse.move(mapBounds.x + mapBounds.width / 2, mapBounds.y + mapBounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(mapBounds.x + mapBounds.width / 2, mapBounds.y + mapBounds.height / 2 - 170, { steps: 10 });
    await page.mouse.up();
  }
  const midpointMarker = (await marker.boundingBox())!;
  const [x, y] = [
    midpointMarker.x + midpointMarker.width / 2 - 25,
    midpointMarker.y + midpointMarker.height / 2 + 42,
  ];
  if (isMobile) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await checkNavigation(forwardLabel, "6.86,101.237", "6.86,101.279");
  await expect(popup).not.toContainText(/===|บริเวณ บริเวณ|ระยะทาง 1 ม\./);
});
