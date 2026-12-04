import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";
const normalCombined = process.env.NEXT_PUBLIC_HDMS_COMBINED_BASEMAP_NORMAL === "1" &&
  process.env.NEXT_PUBLIC_HDMS_LONGDO_OSM_PREVIEW !== "0" && process.env.NEXT_PUBLIC_HDMS_OPEN_TOPO_MAP_ENABLED !== "0" &&
  Boolean(process.env.NEXT_PUBLIC_HDMS_LONGDO_PLACES_KEY || process.env.NEXT_PUBLIC_LONGDO_MAP_KEY);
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
  // The click can return before Leaflet has entered zoom animation. Capture
  // the snapshot only after zoomend has propagated to the route draw state.
  const readZoom = async () => JSON.parse((await routeState.getAttribute("data-public-layer-opacities")) ?? "{}").zoom;
  const previousZoom = await readZoom();
  expect(previousZoom).toEqual(expect.any(Number));
  await toolbar.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(readZoom).toBe(previousZoom + 1);
  await expect(map.locator(".leaflet-zoom-anim")).toHaveCount(0);
  const canvas = await leaflet.elementHandle();
  const camera = await routeState.getAttribute("data-public-layer-opacities");
  await layerButton.click();
  await expect(selector).toHaveValue("longdo");
  const normalSeven = !terrainEnabled && normalCombined;
  await expect(selector.getByRole("option")).toHaveText([
    "Longdo", "ถนน OSM", "ดาวเทียม",
    ...(terrainEnabled || normalSeven ? ["ภูมิประเทศ OpenTopoMap (ทดลอง)"] : []),
    ...(normalSeven ? ["Longdo OSM Vector", "เขตการปกครอง Longdo", "Longdo OSM Vector + จราจร"] : []),
  ]);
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

for (const portal of ["public", "admin"] as const) {
  test(`${portal} Vector background stays below the map canvas, controls and flood popup`, async ({ page, baseURL, isMobile }) => {
    const origin = new URL(baseURL!).origin;
    const renderer = "https://hdms-pattani-longdo-renderer.gentlesparrow16.chatgpt.site";
    // This is a synthetic provider frame on the production protocol, not a network/provider test.
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.route(renderer + "/", route => route.fulfill({ contentType: "text/html", body:
      '<style>body{background:#85bf85}</style><script>const c="hdms-longdo-osm-v3";parent.postMessage({channel:c,type:"listen"},"*");addEventListener("message", e=>{if(e.data.channel===c && e.data.type==="init")parent.postMessage({channel:c,type:"painted"},"*")});</script>',
    }));
    await page.route("**/functions/v1/hdms-api", route => route.fulfill({ json: payload }));
    await page.route(byProvider.longdo, route => route.fulfill({ contentType:"image/svg+xml",body:mockTile }));
    await page.goto(base + (portal === "admin" ? "/admin/" : "/") + "?preview=longdo-osm");
    if (isMobile && portal === "admin") {
      await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
    }
    const map = page.locator("[data-hdms-map]");
    const canvas = map.locator(".leaflet-overlay-pane > canvas");
    const selector = map.getByRole("combobox", { name: "เลือกแผนที่ฐาน" });
    const layers = map.getByRole("button", { name: "เลเยอร์", exact: true });
    await expect(layers).toBeVisible();
    if (await layers.getAttribute("aria-expanded") !== "true") await layers.click();
    await expect(selector).toBeVisible();
    test.skip(await selector.getByRole("option").filter({ hasText: "Longdo OSM Vector" }).count() === 0,
      "The static build needs the optional Longdo browser-key fixture.");
    const originalCanvas = await canvas.elementHandle();
    await selector.selectOption("longdo-osm");
    await expect(map).toHaveAttribute("data-active-base-map", "longdo-osm");
    const frame = map.locator('iframe[data-hdms-longdo-vector="active"]');
    await expect(frame).toBeVisible();
    await expect(frame).toHaveCSS("z-index", "-1");
    await expect(frame).toHaveCSS("pointer-events", "none");
    await expect(map.locator(".leaflet-container")).toHaveCSS("isolation", "isolate");
    expect(await canvas.evaluate((el, old) => el === old, originalCanvas)).toBe(true);
    await layers.click();
    const flood = map.locator(".doh-map-capsule-pin").first();
    if (isMobile) await flood.tap();
    else await flood.click();
    await expect(map.locator(".leaflet-popup")).toBeVisible();
    await map.locator(".leaflet-popup-close-button").click();
    await layers.click();
    await selector.selectOption("longdo");
    await expect(map).toHaveAttribute("data-active-base-map", "longdo");
    await expect(frame).toHaveCount(0);
    await expect(map.locator(".leaflet-container")).toHaveCSS("isolation", "auto");
  });
}


for (const portal of ["public", "admin"] as const) {
  test(`${portal} reuses the negotiated Longdo renderer and holds raster until the newest profile paints`, async ({ page, baseURL, isMobile }) => {
    await page.addInitScript(() => Object.defineProperty(navigator,"connection",{value:{saveData:true}}));
    const origin = new URL(baseURL!).origin;
    const renderer = "https://hdms-pattani-longdo-renderer.gentlesparrow16.chatgpt.site";
    const combinedPath = renderer + "/hdms-v3/combined-b50db168/index.html";
    let frameLoads = 0;
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.route(combinedPath + "?*", route => {
      frameLoads++;
      const profile = new URL(route.request().url()).searchParams.get("profile");
      return route.fulfill({ contentType:"text/html",body:`<style>body{background:#85bf85}</style><script>
        const channel="hdms-longdo-osm-v3", profile=${JSON.stringify(profile)}, origin=${JSON.stringify(origin)};
        const send=(type, data={})=>parent.postMessage({channel,type,profile,...data},origin);
        window.switches=[];
        addEventListener("message", e=>{
          if(e.origin!==origin || e.source!==parent || e.data.channel!==channel)return;
          if(e.data.type==="init")send("painted",{profileSwitch:1});
          if(e.data.type==="switch")window.switches.push({profile:e.data.profile,generation:e.data.generation});
        });
        send("listen");
        </script>` });
    });
    await page.route("**/functions/v1/hdms-api", route => route.fulfill({json:payload}));
    await page.route(byProvider.longdo, route => route.fulfill({contentType:"image/svg+xml",body:mockTile}));
    await page.goto(base + (portal === "admin" ? "/admin/" : "/") + "?preview=basemaps");
    if (isMobile && portal === "admin") await page.getByRole("button",{name:"แผนที่ GIS",exact:true}).click();
    const map = page.locator("[data-hdms-map]");
    const layers = map.getByRole("button",{name:"เลเยอร์",exact:true});
    if (await layers.getAttribute("aria-expanded") !== "true") await layers.click();
    const selector = map.getByRole("combobox",{name:"เลือกแผนที่ฐาน"});
    test.skip(await selector.getByRole("option").filter({hasText:"Longdo OSM Vector"}).count()===0,
      "This test requires the combined-preview flag and an isolated browser-key fixture.");
    const pin = map.locator(".doh-map-capsule-pin").first();
    const tiles = map.locator(".leaflet-tile-pane img.leaflet-tile-loaded").first();
    await expect(pin).toBeVisible();
    await expect(tiles).toBeVisible();
    await expect(pin).toBeVisible();
    const originalPin = await pin.elementHandle();
    await selector.selectOption("longdo-osm");
    await expect(map).toHaveAttribute("data-active-base-map","longdo-osm");
    const iframe = map.locator("iframe[data-hdms-longdo-vector]");
    const originalFrame = await iframe.elementHandle();
    const frame = page.frame({url:new RegExp("combined-b50db168")})!;
    const readSwitches = () => frame.evaluate(() =>
      Reflect.get(window,"switches") as Array<{profile:string; generation:number}>);
    const send = (type: string, profile: string, generation: number) => frame.evaluate(({type,profile,generation,origin}) =>
      parent.postMessage({channel:"hdms-longdo-osm-v3",type,profile,generation,profileSwitch:1},origin), {type,profile,generation,origin});

    await selector.selectOption("longdo-political");
    await expect(iframe).toHaveAttribute("data-hdms-longdo-vector","pending");
    await expect(map).toHaveAttribute("data-active-base-map","longdo");
    await expect(tiles).toBeVisible();
    await selector.selectOption("longdo-osm");
    await expect.poll(readSwitches).toEqual([{profile:"political",generation:1},{profile:"osm",generation:2}]);
    // Both a stale profile and a stale generation with the current profile
    // must leave raster and the new selection's pending state untouched.
    await send("painted","political",1);
    await send("painted","osm",1);
    await expect(iframe).toHaveAttribute("data-hdms-longdo-vector","pending");
    await expect(tiles).toBeVisible();
    await send("painted","osm",2);
    await expect(map).toHaveAttribute("data-active-base-map","longdo-osm");
    await expect(tiles).toBeHidden();
    await selector.selectOption("longdo-traffic");
    await expect.poll(readSwitches).toEqual([
      {profile:"political",generation:1},{profile:"osm",generation:2},{profile:"traffic",generation:3},
    ]);
    expect(frameLoads).toBe(1);
    expect(await iframe.evaluate((element, previous) => element === previous,originalFrame)).toBe(true);
    await send("failed","traffic",3);
    await expect(map).toHaveAttribute("data-active-base-map","longdo");
    await expect(iframe).toHaveCount(0);
    await expect(tiles).toBeVisible();
    expect(await pin.evaluate((element, previous) => element === previous,originalPin)).toBe(true);
  });
}


for (const earlySelection of [false, true]) test(`public map prepares a blank renderer and only fetches SDK after selection (${earlySelection ? "before" : "after"} handshake)`, async ({ page, baseURL }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_LONGDO_RENDERER_STANDBY !== "1", "Use the isolated renderer standby fixture");
  const origin = new URL(baseURL!).origin;
  const combined = "https://hdms-pattani-longdo-renderer.gentlesparrow16.chatgpt.site/hdms-v3/combined-b50db168/index.html";
  let frameLoads=0;
  let providerLoads=0;
  let releaseTile!:()=>void;
  const tileReady=new Promise<void>(resolve=>{releaseTile=resolve;});
  let releaseFrame!:()=>void;
  const frameReady=new Promise<void>(resolve=>{releaseFrame=resolve;});
  if (!earlySelection) releaseFrame();
  await page.addInitScript(() => Object.defineProperty(navigator,"connection",{value:{saveData:false,effectiveType:"4g"}}));
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route("https://api.longdo.com/**", route => { providerLoads++; return route.fulfill({body:"",contentType:"text/javascript"}); });
  await page.route("**/functions/v1/hdms-api", route => route.fulfill({json:payload}));
  await page.route(byProvider.longdo, async route => {
    await tileReady;
    return route.fulfill({contentType:"image/svg+xml",body:mockTile});
  });
  await page.route(combined + "?*", async route => {
    frameLoads++;
    await frameReady;
    return route.fulfill({contentType:"text/html",body:`<script>
      const origin=${JSON.stringify(origin)}, channel="hdms-longdo-osm-v3";
      window.warmSteps=[];
      const send=(type, data={})=>parent.postMessage({channel,type,profile:"osm",...data},origin);
      addEventListener("message", e=>{
        if(e.origin!==origin || e.source!==parent || e.data.channel!==channel)return;
        window.warmSteps.push(e.data.type);
        if(e.data.type==="activate" && e.data.key && Number.isFinite(e.data.lat)){
          const script=document.createElement("script");script.src="https://api.longdo.com/sdk-standby-fixture";
          script.onload=()=>send("painted",{profile:e.data.profile,profileSwitch:1});document.head.append(script);
        }
      });
      send("listen",{rendererStandby:1});
    </script>`});
  });
  try {
    await page.goto(base + "/?preview=basemaps",{waitUntil:"domcontentloaded"});
    const map=page.locator("[data-hdms-map]");
    const pin=map.locator(".doh-map-capsule-pin").first();
    await expect(pin).toBeVisible();
    const earlierPin=await pin.elementHandle();
    const raster=map.locator('.leaflet-tile-pane img[src*="ms.longdo.com"]');
    await expect(raster.first()).toBeAttached();
    expect(frameLoads).toBe(0);
    releaseTile();
    const state=earlySelection ? "warming" : "standby";
    await expect(map.locator(`iframe[data-hdms-longdo-vector="${state}"]`)).toHaveCount(1);
    await expect.poll(() => frameLoads).toBe(1);
    await expect(map).toHaveAttribute("data-active-base-map","longdo");
    await expect(raster.first()).toBeVisible();
    if (!earlySelection) {
      const frame=page.frame({url:/combined-b50db168/})!;
      expect(await frame.evaluate(() => Reflect.get(window,"warmSteps"))).toEqual([]);
    }
    expect(providerLoads).toBe(0);
    const layers = map.getByRole("button",{name:"เลเยอร์",exact:true});
    if(await layers.getAttribute("aria-expanded")!=="true") await layers.click();
    await map.getByRole("combobox",{name:"เลือกแผนที่ฐาน"}).selectOption("longdo-political");
    if (earlySelection) {
      expect(providerLoads).toBe(0);
      releaseFrame();
    }
    await expect(map).toHaveAttribute("data-active-base-map","longdo-political");
    const frame=page.frame({url:/combined-b50db168/})!;
    expect(await frame.evaluate(() => Reflect.get(window,"warmSteps"))).toEqual(["activate"]);
    expect(providerLoads).toBe(1);
    expect(frameLoads).toBe(1);
    expect(await pin.evaluate((p,prior)=>p===prior,earlierPin)).toBe(true);
  } finally {
    releaseFrame();
    releaseTile();
  }
});
