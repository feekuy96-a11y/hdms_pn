import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";
const keyConfigured = Boolean(process.env.NEXT_PUBLIC_HDMS_LONGDO_PLACES_KEY || process.env.NEXT_PUBLIC_LONGDO_MAP_KEY);
const combinedEnabled = keyConfigured && process.env.NEXT_PUBLIC_HDMS_COMBINED_BASEMAP_PREVIEW === "1";
const normalEnabled = keyConfigured && process.env.NEXT_PUBLIC_HDMS_COMBINED_BASEMAP_NORMAL === "1";
const combinedSuffix = normalEnabled ? "" : "?preview=basemaps";
const legacyDisabled = process.env.NEXT_PUBLIC_HDMS_LONGDO_OSM_PREVIEW === "0";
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
      expect(new URL(route.request().url()).pathname).toBe("/");
      expect(new URL(route.request().url()).search).toBe("");
      return route.fulfill({contentType:"text/html",body:`<script>
      const channel="hdms-longdo-osm-v3";
      const exact=${JSON.stringify(origin)};
      function notify(type){parent.postMessage({channel,type},exact)}
      window.addEventListener("message",e=>{
        if(e.source!==parent||e.origin!==exact||e.data.channel!==channel||e.data.type!=="init")return;
        document.documentElement.dataset.legacyInit="yes";
        window.addEventListener("keydown",ev=>notify(ev.key==="1"?"painted":"failed"));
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
    await expect(select.locator('option[value="longdo-osm"]')).toHaveCount(normalEnabled ? 1 : 0);
    const chosen = await open(true);
    select=chosen.select;
    await expect(select).toHaveValue("longdo");
    expect(requests).toBe(0);
    if (!keyConfigured || legacyDisabled) {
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
    await expect(frame).toHaveAttribute("data-hdms-longdo-vector","pending");
    await expect(frame).toHaveCSS("visibility","hidden");
    await expect(chosen.map.locator("[data-hdms-longdo-vector-shield]")).toHaveCount(0);
    const child = (await (await frame.elementHandle())?.contentFrame())!;
    await expect(child.locator("html")).toHaveAttribute("data-legacy-init","yes");
    await child.evaluate(()=>window.dispatchEvent(new KeyboardEvent("keydown",{key:"1"})));
    await expect(frame).toHaveAttribute("data-hdms-longdo-vector","active");
    await expect(frame).toHaveCSS("visibility","visible");
    await expect(raster).toHaveCSS("visibility","hidden");
    await expect(marker).toBeVisible();
    expect(await marker.evaluate((node,previous)=>node===previous,markerRef)).toBe(true);
    await child.evaluate(()=>window.dispatchEvent(new KeyboardEvent("keydown",{key:"2"})));
    await expect(select).toHaveValue("longdo");
    await expect(frame).toHaveCount(0);
    await expect(raster).not.toHaveCSS("visibility","hidden");
    expect(await marker.evaluate((node,previous)=>node===previous,markerRef)).toBe(true);
    expect(requests).toBe(1);
  });
}

for (const portal of ["public", "admin"] as const) {
  test(`${portal}: all basemaps share one dropdown, and switching preserves map overlays`, async ({ page, baseURL, isMobile }) => {
    test.skip(!combinedEnabled && !normalEnabled,
      "The combined preview uses the same browser key gate as the existing Longdo Vector preview");
    const origin = new URL(baseURL!).origin;
    const selectedProfiles: string[] = [];
    let trafficFail = true;
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.route("**/functions/v1/hdms-api", route => route.fulfill({json:payload}));
    for (const provider of Object.values(byProvider)) await page.route(provider, route => route.fulfill({contentType:"image/svg+xml",body:mockTile}));
    await page.route(/^https:\/\/hdms-pattani-longdo-renderer\.gentlesparrow16\.chatgpt\.site\//, route => {
      const url = new URL(route.request().url());
      expect(url.pathname).toBe("/hdms-v3/combined-b50db168/index.html");
      const profile = url.searchParams.get("profile")!;
      expect(["osm", "political", "traffic"]).toContain(profile);
      selectedProfiles.push(profile);
      const command = profile === "traffic" && trafficFail ? "failed" : "painted";
      return route.fulfill({contentType:"text/html",body:`<script>
        const channel="hdms-longdo-osm-v3", exact=${JSON.stringify(origin)}, profile=${JSON.stringify(profile)};
        const notify=(type,p=profile)=>parent.postMessage({channel,type,profile:p},exact);
        addEventListener("message",e=>{
          if(e.source!==parent||e.origin!==exact||e.data.channel!==channel||e.data.type!=="init"||e.data.profile!==profile)return;
          if(profile!=="osm") notify("painted","osm");
          setTimeout(()=>notify(${JSON.stringify(command)}),100);
        });
        notify("listen");
      </script>`});
    });
    const app = base + (portal === "admin" ? "/admin/" : "/");
    await page.goto(app + combinedSuffix);
    if (isMobile && portal === "admin") await page.getByRole("button",{name:"แผนที่ GIS",exact:true}).click();
    const map = page.locator("[data-hdms-map]");
    const mark = map.locator(".doh-map-capsule-pin").first();
    const marker = await mark.elementHandle();
    const leaflet = map.locator(".leaflet-container");
    const originalMap = await leaflet.elementHandle();
    const routeState = map.locator("[data-public-layer-opacities]");
    const originalFilters = await routeState.getAttribute("data-public-layer-opacities");
    await map.getByRole("button",{name:"เลเยอร์",exact:true}).click();
    const select = map.getByRole("combobox",{name:"เลือกแผนที่ฐาน"});
    await expect(select.getByRole("option")).toHaveCount(7);
    await expect(select).toHaveValue("longdo");
    const frame = map.locator("iframe[data-hdms-longdo-vector]");
    const steps = ["road", "sat", "terrain", "longdo-osm", "longdo-political", "longdo-traffic", "longdo-political", "longdo-osm", "terrain", "sat", "road", "longdo"];
    for (const choice of steps) {
      if (choice === "longdo-traffic" && trafficFail) {
        await select.selectOption(choice);
        await expect(map.getByRole("status").filter({hasText:/โหลด .*จราจร.* ไม่สำเร็จ/})).toBeVisible();
        // Wrong-profile 'painted' must not displace the last verified raster.
        await expect(map).toHaveAttribute("data-active-base-map", "terrain");
        await expect(frame).toHaveCount(0);
        trafficFail = false;
      }
      await select.selectOption(choice);
      await expect(map).toHaveAttribute("data-active-base-map", choice);
      await expect(frame).toHaveCount(choice.startsWith("longdo-") ? 1 : 0);
      await expect(mark).toBeVisible();
      expect(await mark.evaluate((current, previous) => current === previous, marker)).toBe(true);
      expect(await leaflet.evaluate((current, previous) => current === previous, originalMap)).toBe(true);
      await expect(routeState).toHaveAttribute("data-public-layer-opacities", originalFilters!);
    }
    expect(selectedProfiles).toEqual(["osm", "political", "traffic", "traffic", "political", "osm"]);
  });
}

for (const portal of ["public", "admin"] as const) {
  test(portal + ": renderable staging conceals raster holes, preserves pointer targets and cleans up", async ({ page, baseURL, isMobile }) => {
    test.skip(!combinedEnabled && !normalEnabled, "Browser-key fixture required.");
    const origin = new URL(baseURL!).origin;
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.route("**/functions/v1/hdms-api", route => route.fulfill({ json: payload }));
    await page.route(byProvider.longdo, route => route.fulfill({ contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
    await page.route(/^https:\/\/hdms-pattani-longdo-renderer\.gentlesparrow16\.chatgpt\.site\//, route =>
      route.fulfill({ contentType: "text/html", body: '<style>html{background:#fa2b61}</style><script>' +
        'const exact=' + JSON.stringify(origin) + ',profile="traffic",channel="hdms-longdo-osm-v3";' +
        'const send=type=>parent.postMessage({type,profile,channel},exact);' +
        'addEventListener("message",e=>{if(e.origin!==exact||e.source!==parent||e.data?.type!=="init"||e.data?.profile!==profile)return;' +
        'document.documentElement.dataset.init="yes";addEventListener("keydown",e=>{if(e.key==="1")send("painted");if(e.key==="2")send("failed")});});send("listen");</script>' }));
    await page.goto(base + (portal === "admin" ? "/admin/" : "/") + combinedSuffix);
    if (isMobile && portal === "admin") await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
    const map = page.locator("[data-hdms-map]"), leaflet = map.locator(".leaflet-container"), marker = map.locator(".doh-map-capsule-pin").first();
    await expect(marker).toBeVisible();
    const bounds = (await leaflet.boundingBox())!;
    const samples = [[.38,.58],[.51,.68],[.63,.73]].map(([fx,fy]) =>
      ({x:Math.floor(bounds.x+fx*bounds.width),y:Math.floor(bounds.y+fy*bounds.height),width:1,height:1}));
    const pixels = async () => {
      const pngs = await Promise.all(samples.map(async clip =>
        (await page.screenshot({ clip, animations: "disabled", scale: "css" })).toString("base64")));
      return page.evaluate(async images => Promise.all(images.map(async png => {
        const image = new Image();
        image.src = "data:image/png;base64," + png;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(image, 0, 0);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
      })), pngs);
    };
    const isProviderColor = (rgb: number[]) => rgb[0] > 235 && rgb[1] < 60 && rgb[2] > 80 && rgb[2] < 110;
    const layers = map.getByRole("button", { name: "เลเยอร์", exact: true });
    const select = map.getByRole("combobox", { name: "เลือกแผนที่ฐาน" });
    const frame = leaflet.locator("iframe[data-hdms-longdo-vector]");
    const shield = leaflet.locator("[data-hdms-longdo-vector-shield]");
    const raster = leaflet.locator(".leaflet-tile-pane");
    const stage = async () => {
      if (await layers.getAttribute("aria-expanded") !== "true") await layers.click();
      await select.selectOption("longdo-traffic");
      await expect(frame).toHaveAttribute("data-hdms-longdo-vector", "pending");
      await expect(frame).toHaveCSS("visibility", "visible");
      await expect(frame).toHaveCSS("pointer-events", "none");
      await expect(frame).toHaveCSS("z-index", "-1");
      await expect(shield).toHaveCSS("z-index", "0");
      await expect(shield).toHaveCSS("background-color",
        await leaflet.evaluate(el => getComputedStyle(el).backgroundColor));
      await expect(shield).toHaveCSS("pointer-events", "none");
      await expect(raster).toHaveCSS("visibility", "visible");
      await expect(leaflet.locator(".leaflet-overlay-pane")).toHaveCSS("z-index", "400");
      const child = (await (await frame.elementHandle())?.contentFrame())!;
      await expect(child.locator("html")).toHaveAttribute("data-init", "yes");
      return child;
    };
    const baseline = await pixels();
    expect(baseline.some(isProviderColor)).toBe(false);
    const pending = await stage();
    await layers.click();
    await expect(select).toBeHidden();
    const shielded = await pixels();
    expect(shielded.some(isProviderColor)).toBe(false);
    expect(shielded).toEqual(baseline);
    if (isMobile) await marker.tap(); else await marker.click();
    await expect(leaflet.locator(".leaflet-popup")).toBeVisible();
    await leaflet.locator(".leaflet-popup-close-button").click();
    await pending.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown",{key:"2"})));
    await expect(frame).toHaveCount(0);
    await expect(shield).toHaveCount(0);
    await expect(map).toHaveAttribute("data-active-base-map","longdo");
    const superseded = await stage();
    await select.selectOption("longdo");
    await expect(frame).toHaveCount(0);
    await expect(shield).toHaveCount(0);
    expect(superseded.isDetached()).toBe(true);
    const final = await stage();
    await layers.click();
    await final.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown",{key:"1"})));
    await expect(frame).toHaveAttribute("data-hdms-longdo-vector","active");
    await expect(shield).toHaveCount(0);
    await expect(raster).toHaveCSS("visibility","hidden");
    expect((await pixels()).some(isProviderColor)).toBe(true);
    await expect(marker).toBeVisible();
  });
}

test("combined basemap link requires one exact query and the explicit build opt-in", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  let providerRequests = 0;
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.hostname === "hdms-pattani-longdo-renderer.gentlesparrow16.chatgpt.site") providerRequests++;
    return url.origin === origin ? route.continue() : route.abort();
  });
  await page.route("**/functions/v1/hdms-api", route => route.fulfill({ json: payload }));
  await page.route(byProvider.longdo, route => route.fulfill({ contentType: "image/svg+xml", body: mockTile }));
  for (const suffix of ["", "?other=1", "?preview=basemap", "?preview=basemaps&preview=basemaps", "?preview=basemaps&preview=longdo-osm",
      "?preview=basemaps&other=1", "?preview=basemaps"]) {
    await page.goto(base + "/" + suffix);
    const map = page.locator("[data-hdms-map]");
    const layers = map.getByRole("button", { name: "เลเยอร์", exact: true });
    if (await layers.getAttribute("aria-expanded") !== "true") await layers.click();
    const selector = map.getByRole("combobox", { name: "เลือกแผนที่ฐาน" });
    await expect(selector.getByRole("option")).toHaveCount(((suffix === "?preview=basemaps" && combinedEnabled) || (suffix === "" && normalEnabled)) ? 7 : 3);
    await expect(selector).toHaveValue("longdo");
    await expect(map.locator("iframe[data-hdms-longdo-vector]")).toHaveCount(0);
  }
  expect(providerRequests).toBe(0);
});
