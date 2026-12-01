import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";
const coords = [[101.233, 6.839], [101.241, 6.846]];
const byProvider = {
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


const enabled = process.env.NEXT_PUBLIC_HDMS_LONGDO_VECTOR_BASEMAPS_ENABLED === "1";
const provider = /^https:\/\/msv\.longdo\.com\/vector\/longdo_(?:osm|political)\.json$/;
const mockVector = "https://vector.invalid/fixture.pbf";
// A single authored MVT road; no provider tile or data.
const osm = Buffer.from([26,25,10,4,114,111,97,100,18,12,8,1,24,2,34,6,9,0,0,10,80,80,40,128,32,120,2]);
const political = Buffer.concat([Buffer.from([26,26,10,5]), Buffer.from("admin"), osm.subarray(8)]);
const fixture = (source: string, layer: string) => ({ version: 8, sources: {
  [source]: { type: "vector", tiles: [mockVector + "?layer=" + layer], maxzoom: 11 },
}, layers: [{ id: "fixture-background", type: "background", paint: { "background-color": "#cbdbea" } },
  { id: "fixture-lines", type: "line", source, "source-layer": layer, paint: { "line-color": "#101010" } }] });

for (const portal of ["public", "admin"] as const) {
  test(`${portal} shared vector respects flag, selection, paint and fallback`, async ({ page, baseURL, isMobile }) => {
    const origin = new URL(baseURL!).origin;
    if (isMobile) await page.setViewportSize({ width: 360, height: 640 });
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const actions: string[] = [];
    await page.route("**/functions/v1/hdms-api", route => {
      actions.push(route.request().postDataJSON()?.action);
      return route.fulfill({ json: payload });
    });
    await page.route(byProvider.longdo, route => route.fulfill({ body: mockTile, contentType: "image/svg+xml" }));
    await page.route(byProvider.sat, route => route.fulfill({ status: 503 }));
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let failPolitical = true;
    const requested: string[] = [];
    await page.route(provider, async route => {
      const isOsm = route.request().url().includes("_osm");
      requested.push(isOsm ? "osm" : "political");
      const headers = { "access-control-allow-origin": "*" };
      if (isOsm) await gate;
      if (!isOsm && failPolitical) return route.fulfill({ status: 403, headers });
      return route.fulfill({ headers, json: isOsm ? fixture("osm", "road") : fixture("longdo", "admin") }).catch(() => {});
    });
    await page.route("https://vector.invalid/fixture.pbf?*", route => route.fulfill({
      headers: { "access-control-allow-origin": "*" }, contentType: "application/vnd.mapbox-vector-tile",
      body: route.request().url().endsWith("admin") ? political : osm,
    }));
    await page.goto(base + (portal === "admin" ? "/admin/" : "/"));
    if (isMobile && portal === "admin") await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
    const map = page.locator("[data-hdms-map]");
    const mapNode = map.locator(":scope > .hdms-map-canvas");
    const tiles = mapNode.locator(":scope > .leaflet-map-pane > .leaflet-tile-pane");
    const pin = map.locator(".doh-map-capsule-pin").first();
    const layer = map.getByRole("button", { name: "เลเยอร์", exact: true });
    const select = map.getByRole("combobox", { name: "เลือกแผนที่ฐาน" });
    await expect(pin).toBeVisible();
    await expect(map).toHaveAttribute("data-active-base-map", "longdo");
    await layer.click();
    expect(requested).toEqual([]);
    if (!enabled) {
      await expect(select.getByRole("option")).toHaveText(["Longdo", "ถนน OSM", "ดาวเทียม"]);
      await expect(map.locator("[data-vector-slot]")).toHaveCount(0);
      return;
    }
    const originalMap = await mapNode.elementHandle();
    const originalPin = await pin.elementHandle();
    try {
      if (isMobile) await select.selectOption("longdo-osm");
      else { await select.focus(); await select.press("ArrowDown"); }
      await expect.poll(() => requested).toEqual(["osm"]);
      await expect(map).toHaveAttribute("data-active-base-map", "longdo");
      await expect(tiles).toHaveCSS("opacity", "1");
    } finally { release(); }
    await expect(map).toHaveAttribute("data-active-base-map", "longdo-osm");
    await expect(tiles).toHaveCSS("opacity", "0");
    await select.selectOption("longdo-political");
    await expect(map.getByText(/โหลด Longdo เขตการปกครอง.*ไม่สำเร็จ/)).toBeVisible();
    await expect(map).toHaveAttribute("data-active-base-map", "longdo-osm");
    failPolitical = false;
    await select.selectOption("longdo-political");
    await expect(map).toHaveAttribute("data-active-base-map", "longdo-political");
    await expect(map.getByRole("link", { name: "NuMAP" })).toBeVisible();
    await expect(map.locator("[data-vector-slot] canvas")).toHaveCount(1);
    await layer.click();
    if (isMobile) await pin.tap(); else await pin.click();
    await expect(map.locator(".leaflet-popup")).toBeVisible();
    await expect(map.locator(".leaflet-popup .leaflet-tile-pane")).toHaveCSS("opacity", "1");
    await map.locator("[data-vector-slot] canvas").dispatchEvent("webglcontextlost");
    await expect(map).toHaveAttribute("data-active-base-map", "longdo");
    await expect(tiles).toHaveCSS("opacity", "1");
    await expect(map.locator("[data-vector-slot] canvas")).toHaveCount(0);
    expect(await mapNode.evaluate((current, prior) => current === prior, originalMap)).toBe(true);
    expect(await pin.evaluate((current, prior) => current === prior, originalPin)).toBe(true);
    expect(actions.length).toBeGreaterThan(0);
    expect(actions.every(a => portal === "public" ? a === "getPublicSystemDataAction" :
      ["getSystemDataAction", "getAdminOperationalDataAction", "getAdminStaticGisDataAction"].includes(a))).toBe(true);
  });
}
