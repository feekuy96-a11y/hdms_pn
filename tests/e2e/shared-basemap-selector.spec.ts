import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";
const coords = [[101.233, 6.839], [101.241, 6.846]];
const byProvider = {
  terrain: /^https:\/\/a\.tile\.opentopomap\.org\//,
  longdo: /^https:\/\/ms\.longdo\.com\//,
  road: /^https:\/\/(?:[a-z]+\.)?tile\.openstreetmap\.org\//,
  sat: /^https:\/\/server\.arcgisonline\.com\//,
};
const mockTile = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#bdcbe0"/></svg>';
const date = "2026-11-25T10:00:00.000Z";
const payload = {
  updatedAt: date,
  floodRoutes: [{ id: "BASE-F", route_no: "43", section_name: "ช่วงทดสอบฐานแผนที่", km_start: "97+100", km_end: "97+200",
    lat_start: 6.839, lon_start: 101.233, lat_end: 6.846, lon_end: 101.241, coordinates_json: coords,
    is_active: true, water_level_cm: 25, traffic_status: "WARNING", updated_at: date }],
  detourRoutes: [{ id: "BASE-D", route_name: "ทางเลี่ยงทดสอบฐานแผนที่", is_active: true, direction_mode: "TWO_WAY",
    lon_start: 101.221, lat_start: 6.843, lon_end: 101.229, lat_end: 6.846, coordinates_json: [[101.221, 6.843], [101.229, 6.846]], updated_at: date }],
  highwayLayers: [], offices: [], timelineUpdates: [], mitigationProjects: [], mapStyles: null,
  systemSettings: { name: "แผนที่ทดสอบ", org: "หน่วยงานทดสอบ", phone: "1586" },
};

for (const terrainEnabled of [false, true]) for (const portal of ["public", "admin"] as const) {
test(`${portal} ${terrainEnabled ? "explicit terrain preview" : "standard"} shared dropdown loads only requested raster and preserves same map and actions if it fails`, async ({ page, baseURL, isMobile }) => {
  const origin = new URL(baseURL!).origin;
  const calls = { longdo: 0, road: 0, sat: 0, terrain: 0 };
  let completeStreet!: () => void;
  const street = new Promise<void>((resolve) => { completeStreet = resolve; });
  let satelliteFails = true;
  let terrainFails = true;
  const actions: string[] = [];
  if (isMobile) await page.setViewportSize({ width: 360, height: 640 });
  await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route("**/functions/v1/hdms-api", (route) => {
    actions.push(route.request().postDataJSON()?.action);
    return route.fulfill({ json: payload });
  });
  for (const provider of ["longdo", "road", "sat", "terrain"] as const) {
    await page.route(byProvider[provider], async (route) => {
      calls[provider]++;
      if (provider === "road") await street;
      if ((provider === "sat" && satelliteFails) || (provider === "terrain" && terrainFails)) return route.fulfill({ status: 503 });
      return route.fulfill({ contentType: "image/svg+xml", body: mockTile });
    });
  }
  await page.goto(base + (portal === "admin" ? "/admin/" : "/") + (terrainEnabled ? "?preview=opentopomap" : ""));
  if (isMobile && portal === "admin") {
    await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
  }
  const map = page.locator("[data-hdms-map]");
  const leaflet = map.locator(".leaflet-container");
  const toolbar = map.getByRole("group", { name: "เครื่องมือแผนที่" });
  const layerButton = toolbar.getByRole("button", { name: "เลเยอร์", exact: true });
  const panel = map.getByRole("region", { name: "เลเยอร์และสัญลักษณ์แผนที่" });
  const selector = panel.getByRole("combobox", { name: "เลือกแผนที่ฐาน" });
  const flood = map.locator(".doh-map-capsule-pin").first();
  const routeState = map.locator("[data-public-layer-opacities]");
  await expect(flood).toBeVisible();
  await expect(map).toHaveAttribute("data-active-base-map", "longdo");
  await expect.poll(() => calls.longdo).toBeGreaterThan(0);
  expect(calls.road).toBe(0);
  expect(calls.terrain).toBe(0);
  expect(calls.sat).toBe(0);
  await toolbar.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(map.locator(".leaflet-zoom-anim")).toHaveCount(0);
  const canvas = await leaflet.elementHandle();
  const camera = await routeState.getAttribute("data-public-layer-opacities");
  await layerButton.click();
  await expect(selector).toHaveValue("longdo");
  await expect(selector.getByRole("option")).toHaveText(terrainEnabled ? ["Longdo", "ถนน OSM", "ดาวเทียม", "ภูมิประเทศ OpenTopoMap (ทดลอง)"] : ["Longdo", "ถนน OSM", "ดาวเทียม"]);
  await expect(selector).toBeVisible();
  await selector.focus();
  await expect(selector).toBeFocused();
  const box = await selector.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  // Native keyboard flow on desktop; mobile projects also exercise the same select.
  if (isMobile) await selector.selectOption("road");
  else await selector.press("ArrowDown");
  await expect(panel.getByRole("status")).toHaveText(/กำลังโหลดแผนที่ ถนน OSM/);
  await expect(map).toHaveAttribute("data-active-base-map", "longdo");
  await expect(map.locator('.leaflet-tile-pane img[src*="ms.longdo.com"]').first()).toBeVisible();
  await expect.poll(() => calls.road).toBeGreaterThan(0);
  completeStreet();
  await expect(map).toHaveAttribute("data-active-base-map", "road");
  expect(calls.sat).toBe(0);
  await selector.selectOption("sat");
  await expect(panel.getByRole("status")).toHaveText("โหลด ดาวเทียม ไม่สำเร็จ ยังแสดง ถนน OSM");
  await expect(selector).toHaveValue("road");
  await expect(map).toHaveAttribute("data-active-base-map", "road");
  await expect(map.locator('.leaflet-tile-pane img[src*="openstreetmap.org"]').first()).toBeVisible();
  satelliteFails = false;
  await selector.selectOption("sat");
  await expect(map).toHaveAttribute("data-active-base-map", "sat");
  if (terrainEnabled) {
    expect(calls.terrain).toBe(0);
    await selector.selectOption("terrain");
    await expect(panel.getByRole("status")).toHaveText(/โหลด .*OpenTopoMap.* ไม่สำเร็จ ยังแสดง ดาวเทียม/);
    await expect(map).toHaveAttribute("data-active-base-map", "sat");
    await expect(map.locator('.leaflet-tile-pane img[src*="arcgisonline.com"]').first()).toBeVisible();
    terrainFails = false;
    await selector.selectOption("terrain");
    await expect(map).toHaveAttribute("data-active-base-map", "terrain");
    await expect(map.locator('.leaflet-tile-pane img[src*="opentopomap.org"]').first()).toBeVisible();
    await expect(map.locator(".leaflet-control-attribution")).toContainText("SRTM, Sonny");
    await expect(map.locator(".leaflet-control-attribution").getByRole("link", { name: "OpenTopoMap", exact: true })).toBeVisible();
  }
  expect(await leaflet.evaluate((current, previous) => current === previous, canvas)).toBe(true);
  await expect(routeState).toHaveAttribute("data-public-layer-opacities", camera!);
  await layerButton.click();
  if (isMobile) await flood.tap();
  else await flood.click();
  await expect(map.locator(".leaflet-popup")).toBeVisible();
  expect(actions.length).toBeGreaterThan(0);
  const expected = portal === "public" ? ["getPublicSystemDataAction"]
    : ["getSystemDataAction", "getAdminOperationalDataAction", "getAdminStaticGisDataAction"];
  expect(actions.every((action) => expected.includes(action))).toBe(true);
});
}
