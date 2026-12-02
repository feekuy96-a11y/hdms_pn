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

for (const portal of ["public", "admin"] as const) {
  test(`${portal}: opt-in vector preserves raster and incidents and restores raster after loss`, async ({page, baseURL, isMobile}) => {
    const origin = new URL(baseURL!).origin;
    let requests = 0;
    const app = base + (portal === "admin" ? "/admin/" : "/");
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.route("**/functions/v1/hdms-api", route => route.fulfill({json:payload}));
    await page.route(byProvider.longdo, route => route.fulfill({contentType:"image/svg+xml",body:mockTile}));
    await page.route("https://hdms-pattani-longdo-renderer.gentlesparrow16.chatgpt.site/", route => {
      requests++;
      return route.fulfill({contentType:"text/html",body:`<script>
      const channel="hdms-longdo-osm-v3";
      const exact=${JSON.stringify(origin)};
      function notify(type){parent.postMessage({channel,type},exact)}
      window.addEventListener("message",e=>{
        if(e.source!==parent||e.origin!==exact||e.data.channel!==channel||e.data.type!=="init")return;
        setTimeout(()=>notify("painted"),300);
        window.addEventListener("keydown",()=>notify("failed"));
      });
      notify("listen");
      </script>`});
    });
    const open = async (preview: boolean) => {
      await page.goto(app + (preview ? "?preview=longdo-osm" : ""));
      if (isMobile && portal === "admin") await page.getByRole("button",{name:"แผนที่ GIS",exact:true}).click();
      const map = page.locator("[data-hdms-map]");
      await expect(map.locator(".doh-map-capsule-pin").first()).toBeVisible();
      await map.getByRole("button",{name:"เลเยอร์",exact:true}).click();
      return { map, select:map.getByRole("combobox",{name:"เลือกแผนที่ฐาน"}) };
    };
    let {select} = await open(false);
    await expect(select.locator('option[value="longdo-osm"]')).toHaveCount(0);
    const chosen = await open(true);
    select=chosen.select;
    await expect(select).toHaveValue("longdo");
    expect(requests).toBe(0);
    if (!process.env.NEXT_PUBLIC_HDMS_LONGDO_PLACES_KEY && !process.env.NEXT_PUBLIC_LONGDO_MAP_KEY) {
      await expect(select.locator('option[value="longdo-osm"]')).toHaveCount(0);
      return;
    }
    const marker = chosen.map.locator(".doh-map-capsule-pin").first();
    const markerRef = await marker.elementHandle();
    const raster = chosen.map.locator(".leaflet-tile-pane").first();
    await select.selectOption("longdo-osm");
    await expect(raster).not.toHaveCSS("visibility","hidden");
    const frame = chosen.map.locator("iframe[data-hdms-longdo-vector]");
    await expect(frame).toHaveAttribute("sandbox","allow-scripts allow-same-origin");
    await expect(frame).toHaveAttribute("data-hdms-longdo-vector","active");
    await expect(raster).toHaveCSS("visibility","hidden");
    await expect(marker).toBeVisible();
    expect(await marker.evaluate((node,previous)=>node===previous,markerRef)).toBe(true);
    const current = await frame.elementHandle();
    const child = await current?.contentFrame();
    await child?.evaluate(()=>window.dispatchEvent(new KeyboardEvent("keydown")));
    await expect(select).toHaveValue("longdo");
    await expect(frame).toHaveCount(0);
    await expect(raster).not.toHaveCSS("visibility","hidden");
    expect(await marker.evaluate((node,previous)=>node===previous,markerRef)).toBe(true);
    expect(requests).toBe(1);
  });
}
