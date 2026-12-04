import { expect, test, type Page } from "@playwright/test";
import { floodIncidentAnchor, incidentPolylineMidpoint } from "../../components/map/incident-polyline-midpoint";
import { getDetourSymbolOffsets } from "../../components/map/detour-symbol-spacing";
import { buildZoomAdaptiveFloodPinSpec } from "../../components/map/longdo-layer-builders";
import { DEFAULT_MAP_STYLES } from "../../lib/constants";

const base = process.env.BASE_PATH || "";
const before = process.env.HDMS_MARKER_BASELINE === "1";
const date = "2026-11-26T07:00:00.000Z";
const styles = structuredClone(DEFAULT_MAP_STYLES);
Object.assign(styles.flood, { color: "#2563eb", pattern: "dash", dashArray: "9,5", animationEnabled: false });
Object.assign(styles.detour, { color: "#6b21a8", pattern: "solid", dashArray: "", animationEnabled: false });
const flood = {
  id: "TYPE-A", route_no: "43", section_name: "ช่วงทดสอบ", km_start: "97+100", km_end: "97+300",
  lon_start: 101.227, lat_start: 6.834, lon_end: 101.236, lat_end: 6.835, water_level_cm: 25, traffic_status: "WARNING",
  coordinates_json: [[101.227, 6.834], [101.236, 6.835]], is_active: true, updated_at: date, direction_meta: { eventId: "TYPE-EVENT" },
};
const sample = {
  updatedAt: date, floodRoutes: [flood, {
    ...flood, id: "TYPE-B", km_start: "97+300", km_end: "97+600", water_level_cm: 40, traffic_status: "CLOSED",
    lon_start: 101.236, lat_start: 6.835, lon_end: 101.265, lat_end: 6.841, coordinates_json: [[101.236, 6.835], [101.265, 6.841]],
  }],
  detourRoutes: [{
    id: "TYPE-D", route_name: "ทางเลี่ยงจำลอง", is_active: true, direction_mode: "TWO_WAY", updated_at: date,
    lon_start: 101.246, lat_start: 6.811, lon_end: 101.254, lat_end: 6.818, coordinates_json: [[101.246, 6.811], [101.251, 6.815], [101.254, 6.818]],
  }], highwayLayers: [], offices: [], timelineUpdates: [], mitigationProjects: [], mapStyles: styles,
  systemSettings: { name: "แผนที่ทดสอบ", org: "หน่วยงานทดสอบ", phone: "1586" },
};
async function fixture(page: Page, origin: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route(/\/functions\/v1\/hdms-api\/?$/, (route) => route.fulfill({ json: sample }));
}

test("incident midpoint follows length and balancing preserves the ground anchors", () => {
  const midpoint = incidentPolylineMidpoint([[101,7],[101.001,7],[101.1,7]]);
  expect(midpoint?.[0]).toBeCloseTo(7);
  expect(midpoint?.[1]).toBeCloseTo(101.05);
  const bend = [[101,7],[101.005,7],[101.005,7.04]];
  expect(incidentPolylineMidpoint(bend)?.[1]).toBe(101.005);
  expect(incidentPolylineMidpoint([...bend].reverse())?.[0]).toBeCloseTo(incidentPolylineMidpoint(bend)![0], 8);
  expect(floodIncidentAnchor([[NaN,7]],101,7)).toEqual({ position:[7,101], recordedStart:true });
  expect(floodIncidentAnchor([],0,0)).toBeNull();
  for (const [gap, amount] of [[0,14],[24,2],[30,0],[40,0]]) {
    const a={key:"detour:A",x:0,y:0}, b={key:"flood:B",x:gap,y:0};
    const shifts=getDetourSymbolOffsets([a,b]);
    expect(shifts.get(a.key)?.x).toBe(amount ? -amount : 0);
    expect(shifts.get(b.key)?.x).toBe(amount);
    expect(getDetourSymbolOffsets([b]).get(b.key)).toEqual({ x:0,y:0 });
  }
  const clearDiagonal = getDetourSymbolOffsets([{key:"detour:A",x:0,y:0},{key:"flood:B",x:28,y:28}]);
  expect(clearDiagonal.get("flood:B")).toEqual({x:0,y:0});
  const closeDiagonal = [{key:"detour:A",x:0,y:0},{key:"flood:B",x:10,y:10}];
  const diagonal = getDetourSymbolOffsets(closeDiagonal);
  expect(diagonal.get("flood:B")?.x).toBeCloseTo(diagonal.get("flood:B")!.y);
  expect(diagonal.get("flood:B")?.x).toBeCloseTo(-diagonal.get("detour:A")!.x);
  // Anonymized projected center positions seen on the staff HDMS map after #177.
  const observed = [{key:"detour:A",x:-10,y:-8},{key:"detour:B",x:7,y:33},{key:"flood:near",x:8,y:38},{key:"flood:target",x:0,y:0}];
  const replayed = getDetourSymbolOffsets(observed).get("flood:target")!;
  expect(Math.hypot(replayed.x,replayed.y)).toBeCloseTo(7.5968757625671515);
  const dense = Array.from({length:9},(_,i)=>({key:String(i),x:100,y:100}));
  const displaced = [...getDetourSymbolOffsets(dense).values()];
  expect(new Set(displaced.map(p=>JSON.stringify(p))).size).toBe(9);
  expect(Math.max(...displaced.map(p=>Math.hypot(p.x,p.y)))).toBeLessThan(Math.hypot(36,36));
  for (const [i, a] of displaced.entries()) for (const b of displaced.slice(i + 1)) {
    expect(Math.hypot(a.x-b.x,a.y-b.y)).toBeGreaterThanOrEqual(28 - 1e-7);
  }
  for (const zoom of [11, 12, 15]) {
    for (const statusLabel of ["ผ่านไม่ได้", "รอตรวจสอบสถานะ"]) {
      const spec = buildZoomAdaptiveFloodPinSpec({
        flood: { route_no: "4061" },
        capsuleClass: "doh-capsule-tag doh-capsule-red",
        statusLabel,
        sideBadge: "",
        levelText: "85 ซม.",
        segmentCount: statusLabel === "รอตรวจสอบสถานะ" ? 4 : undefined,
      }, zoom, "#dc2626");
      expect(spec.iconSize).toEqual([28, 28]);
      expect(spec.iconAnchor).toEqual([14, 14]);
      expect(spec.html).toContain("width:28px;height:28px");
    }
  }
});

for (const admin of [false, true]) {
  test(`${admin ? "Admin" : "Public"} type markers stay distinct while group/split preserve traffic meaning`, async ({ page, isMobile, baseURL }, testInfo) => {
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await fixture(page, new URL(baseURL!).origin);
    await page.goto(base + (admin ? "/admin/" : "/"));
    if (admin && isMobile) await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
    const map = page.locator("[data-hdms-map]");
    const pins = map.locator(".doh-map-capsule-pin");
    const detour = map.locator(".doh-detour-symbol .doh-route-symbol");
    const layers = map.getByRole("button", { name: "เลเยอร์", exact: true });
    await expect(pins).toHaveCount(1);
    await expect(detour).toBeVisible();
    await expect(pins.first().locator('.doh-type-flood-wave svg')).toHaveCSS("stroke", "rgb(255, 255, 255)");
    await expect(pins.first()).toHaveAttribute("aria-label", /ผ่านไม่ได้/);
    await map.screenshot({ path: testInfo.outputPath("grouped.png"), animations: "disabled" });
    await layers.click();
    const wave = await pins.first().locator('[data-flood-type-glyph="wave"]').getAttribute("d");
    const legend = map.getByRole("region",{name:"เลเยอร์และสัญลักษณ์แผนที่"});
    const referencePaths = await legend.locator('[data-flood-type-glyph="wave"]').evaluateAll(el=>el.map(path=>path.getAttribute("d")));
    expect(referencePaths).toHaveLength(2);
    expect(referencePaths.every(path=>path===wave)).toBe(true);
    const split = map.getByRole("button", { name: "แยกช่วง", exact: true });
    if (!await split.isVisible()) await map.getByText("ตั้งค่าเพิ่มเติม", { exact: true }).click();
    await split.click();
    await expect(split).toHaveAttribute("aria-pressed", "true");
    await layers.click();
    await expect(pins).toHaveCount(2);
    await map.screenshot({ path: testInfo.outputPath("split.png"), animations: "disabled" });
    if (before) return;
    const c = map.locator(".doh-capsule-red.doh-type-flood");
    const w = map.locator(".doh-capsule-orange.doh-type-flood");
    await expect(c).toBeVisible();
    await expect(w).toBeVisible();
    await expect(c).toHaveCSS("color", "rgb(255, 255, 255)");
    await expect(w.locator(".doh-type-flood-wave")).toHaveCSS("background-image", /linear-gradient/);
    await expect(detour).toHaveCSS("background-image", /linear-gradient.*255, 227, 148.*246, 187, 71/);
    await expect(detour).toHaveCSS("color", "rgb(20, 35, 49)");
    await expect(map.locator(".doh-type-flood .hdms-status-sign")).toHaveCount(0);
    await expect(c).toHaveCSS("--flood-pin-accent", "#dc2626");
    await expect(w).toHaveCSS("--flood-pin-accent", "#f97316");
    await expect(w).toHaveAttribute("title", /รถเล็กผ่านไม่ได้/);
    expect(await c.locator(".doh-type-flood-wave").evaluate(el => getComputedStyle(el).backgroundImage))
      .toBe(await w.locator(".doh-type-flood-wave").evaluate(el => getComputedStyle(el).backgroundImage));

    const contrast = await map.evaluate(() => {
      const lum = (r: number, g: number, b: number) => [r, g, b].map((x) => x / 255)
        .map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
        .reduce((s, v, i) => s + [0.2126, 0.7152, 0.0722][i] * v, 0);
      return [".doh-type-flood-wave", ".doh-type-detour"].map((selector) => {
        const css = getComputedStyle(document.querySelector(selector)!);
        const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
        const read = (value: string) => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = value;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
          return lum(r, g, b);
        };
        const fg = read(css.color);
        const stops = css.backgroundImage.match(/(?:rgba?|color)\([^()]+\)/g) || [css.backgroundColor];
        return Math.min(...stops.map(read).map((bg) => (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05)));
      });
    });
    expect(contrast).toHaveLength(2);
    for (const ratio of contrast) expect(ratio).toBeGreaterThanOrEqual(4.5);
    console.log("MARKER_CONTRAST " + JSON.stringify({ admin, isMobile, flood: contrast[0], detour: contrast[1] }));
  });
}

const knownStatuses = [
  ["CLOSED", "red", "ผ่านไม่ได้"],
  ["NO_SMALL_VEHICLES", "orange", "รถเล็กไม่สามารถผ่านได้"],
  ["ONE_LANE", "amber", "รถเล็กผ่านได้ ๑ ช่องทาง"],
  ["LIGHT_VEHICLES_ONLY", "sky", "รถทุกชนิดผ่านได้แต่ไม่สะดวก"],
  ["PASSABLE", "emerald", "ผ่านได้ปกติ"],
] as const;

test("five statuses share a solid outline and have distinct glow and gradient labels", async ({ page, baseURL, isMobile }, testInfo) => {
  test.skip(isMobile || before, "Desktop capture of five status fixtures");
  await page.setViewportSize({ width: 1440, height: 900 });
  await fixture(page, new URL(baseURL!).origin);
  await page.route(/\/functions\/v1\/hdms-api\/?$/, (route) => route.fulfill({ json: {
    ...sample,
    floodRoutes: knownStatuses.map(([status], i) => {
      const lng = 101.12 + i * 0.06;
      return { ...flood, id: "ICON-" + i, route_no: String(40 + i), traffic_status: status,
        lon_start: lng, lat_start: 6.835, lon_end: lng + 0.008, lat_end: 6.839,
        direction_meta: { eventId: "ICON-EVENT-" + i },
        coordinates_json: [[lng, 6.835], [lng + 0.008, 6.839]] };
    }),
  } }));
  await page.goto(base + "/");
  const bands = new Set<string>();
  const glyphs = new Set<string>();
  const edges = new Set<string>();
  const glows = new Set<string>();
  const silhouettes = new Set<string>();
  for (const theme of ["light", "dark"] as const) {
    if (theme === "dark") await page.getByRole("button", { name: "เปิดธีมมืด" }).click();
    for (const [, key, label] of knownStatuses) {
      const marker = page.locator(`.doh-type-flood.doh-capsule-${key === "emerald" ? "green" : key}`);
      await expect(marker).toHaveAttribute("title", new RegExp(label));
      await expect(marker.locator("svg")).toHaveCount(1);
      const shape = marker.locator('[data-flood-type-glyph="wave"]');
      await expect(shape).toHaveCount(1);
      glyphs.add((await shape.getAttribute("d"))!);
      await expect(marker.locator(".doh-flood-pin-label")).toHaveCount(0);
      const circle = marker.locator(".doh-type-flood-wave");
      const appearance=await circle.evaluate(el=>{
        const style=getComputedStyle(el);
        return {outline:`${style.outlineStyle}:${style.outlineWidth}`,glow:style.boxShadow};
      });
      edges.add(appearance.outline);
      glows.add(appearance.glow);
      silhouettes.add(await circle.evaluate(el => getComputedStyle(el).borderRadius));
      await expect(marker.locator(".doh-type-flood-wave svg")).toHaveCSS("stroke", "rgb(255, 255, 255)");
      await expect(marker.locator(".hdms-status-sign")).toHaveCount(0);
      bands.add(await marker.evaluate(el => getComputedStyle(el).getPropertyValue("--flood-pin-accent").trim()));
      await marker.screenshot({ path: testInfo.outputPath(`map-status-${key}-${theme}.png`), animations: "disabled" });
    }
  }
  expect(bands.size).toBe(5);
  expect(glyphs.size).toBe(1);
  expect([...edges]).toEqual(["solid:2px"]);
  expect(glows.size).toBe(5);
  expect(silhouettes).toEqual(new Set(["50%"]));
  const zoom = page.getByRole("button", { name: "Zoom in", exact: true });
  await zoom.click();
  const labels = page.locator(".doh-capsule-zoom-mid .doh-flood-pin-label");
  await expect(labels).toHaveCount(5);
  const labelColors = await labels.evaluateAll((elements) => elements.map((el) => getComputedStyle(el).backgroundImage));
  expect(new Set(labelColors).size).toBe(5);
  for (const element of await labels.all()) await expect(element).toHaveCSS("background-image", /linear-gradient/);
});

for (const admin of [false, true]) {
  test(`${admin ? "Admin" : "Public"} detour symbols clear collisions without merging route identities`, async ({ page, isMobile, baseURL }) => {
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await fixture(page, new URL(baseURL!).origin);
    const start = [101.240, 6.829];
    const end = [101.256, 6.829];
    const midpoint = [101.248, 6.829];
    const detour = { ...sample.detourRoutes[0], id: "SPACE-A", route_name: "ทางเลี่ยงทดสอบคู่",
      lon_start: start[0], lat_start: start[1], lon_end: end[0], lat_end: end[1],
      coordinates_json: [start, midpoint, end],
      reverse_coordinates_json: [[end[0], end[1] + .002], [midpoint[0], midpoint[1] + .002], [start[0], start[1] + .002]],
    };
    await page.route(/\/functions\/v1\/hdms-api\/?$/, (route) => route.fulfill({ json: {
      ...sample, floodRoutes: [], detourRoutes: [detour, {
        ...detour, id: "SPACE-B", route_name: "ทางเลี่ยงทดสอบอิสระ", direction_mode: "FORWARD_ONLY", reverse_coordinates_json: [],
        coordinates_json: [[101.244, 6.829], [101.252, 6.829], [101.260, 6.829]],
      }],
    } }));
    await page.goto(base + (admin ? "/admin/" : "/"));
    if (admin && isMobile) await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
    const map = page.locator("[data-hdms-map]");
    const symbols = map.locator(".doh-detour-symbol");
    const shifted = symbols.locator("xpath=self::*[@data-detour-symbol-shifted]");
    const partlyMoved = () => symbols.evaluateAll(items => items.every(item => {
      const icon = item.querySelector(".doh-route-symbol")!.getBoundingClientRect();
      const target = document.elementFromPoint(icon.left + icon.width / 2, icon.top + icon.height / 2);
      return target !== null && item.contains(target);
    }));
    await expect(symbols).toHaveCount(2);
    await expect(shifted).toHaveCount(2);
    await expect.poll(partlyMoved).toBe(true);
    const layers = map.getByRole("button", { name: "เลเยอร์", exact: true });
    await layers.click();
    const panel = map.getByRole("region", { name: "เลเยอร์และสัญลักษณ์แผนที่" });
    const split = panel.getByRole("button", { name: "แยกตามทิศทาง", exact: true });
    if (!await split.isVisible()) await panel.getByText("ตั้งค่าเพิ่มเติม", { exact: true }).click();
    await split.click();
    await layers.click();
    await expect(symbols).toHaveCount(3);
    await expect(shifted).toHaveCount(2);
    await expect.poll(partlyMoved).toBe(true);
    const zoom = map.getByRole("button", { name: "Zoom in", exact: true });
    const zoomLevel = () => map.locator("[data-public-layer-opacities]").evaluate((e) => JSON.parse(e.getAttribute("data-public-layer-opacities") || "{}").zoom as number);
    const initialZoom = await zoomLevel();
    expect(initialZoom).toBeLessThan(14);
    for (let level = initialZoom; level < 14; level++) {
      await zoom.click();
      await expect.poll(zoomLevel).toBe(level + 1);
    }
    await expect(shifted).toHaveCount(2);
    await expect(map.locator('.doh-detour-symbol[aria-label*="อิสระ"]')).not.toHaveAttribute("data-detour-symbol-shifted", "");
    await expect.poll(partlyMoved).toBe(true);
    const inMap = map.locator('.doh-detour-symbol[aria-label^="ขากลับ B → A:"]');
    await expect(inMap).toHaveAttribute("aria-label", /ทางเลี่ยงทดสอบคู่/);
    await inMap.press("Enter");
    const popup = map.locator(".doh-detour-leaflet-popup");
    await expect(popup).toContainText("ทางเลี่ยงทดสอบคู่");
    await expect(popup.locator('button[id^="detour-btn-rev-"]')).toHaveAttribute("aria-pressed", "true");
  });
}

for (const admin of [false, true]) {
  test(`${admin ? "Admin" : "Public"} mixed incident overlap splits the displacement and keeps both live actions`, async ({ page, isMobile, baseURL }) => {
    await fixture(page, new URL(baseURL!).origin);
    const line = [[101.240, 6.86], [101.241, 6.86], [101.256, 6.86]];
    await page.route(/\/functions\/v1\/hdms-api\/?$/, route => route.fulfill({ json: {
      ...sample, floodRoutes: [{ ...flood, coordinates_json: line }],
      detourRoutes: [{ ...sample.detourRoutes[0], coordinates_json: line, direction_mode: "FORWARD_ONLY" }],
    } }));
    await page.goto(base + (admin ? "/admin/" : "/"));
    if (admin && isMobile) await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
    const map = page.locator("[data-hdms-map]");
    const floodIcon = map.locator(".doh-map-capsule-pin");
    const detourIcon = map.locator(".doh-detour-symbol");
    await expect(floodIcon).toHaveAttribute("data-flood-symbol-shifted", "");
    await expect(detourIcon).toHaveAttribute("data-detour-symbol-shifted", "");
    const displacement = await map.locator(".doh-map-capsule-pin,.doh-detour-symbol").evaluateAll(icons =>
      icons.map(icon => parseFloat((icon as HTMLElement).style.marginLeft) + (icon.classList.contains("doh-detour-symbol") ? 15 : 14)));
    expect(displacement).toEqual(expect.arrayContaining([-14, 14]));
    await expect(floodIcon).toHaveCSS("--hdms-detour-leader-length", "14px");
    await expect(detourIcon).toHaveCSS("--hdms-detour-leader-length", "14px");
    await floodIcon.locator(".doh-type-flood-wave").click();
    await expect(map.locator(".doh-flood-leaflet-popup")).toContainText(flood.section_name);
    await map.locator(".leaflet-popup-close-button").click();
    if (!admin) {
      await detourIcon.locator(".doh-route-symbol").click();
      await expect(map.locator(".doh-detour-leaflet-popup")).toContainText(sample.detourRoutes[0].route_name);
    }
  });
}

test("dense mixed incident symbols stay individually clickable without drift", async ({ page, baseURL }) => {
  await fixture(page, new URL(baseURL!).origin);
  const line = [[101.240, 6.86], [101.241, 6.86], [101.256, 6.86]];
  await page.route(/\/functions\/v1\/hdms-api\/?$/, route => route.fulfill({ json: {
    ...sample,
    floodRoutes: Array.from({ length:4 }, (_, i)=>({ ...flood, id:"DENSE-F-"+i, coordinates_json: line, direction_meta:{ eventId:"DENSE-E-"+i } })),
    detourRoutes: Array.from({ length:5 }, (_, i)=>({ ...sample.detourRoutes[0], id:"DENSE-D-"+i, coordinates_json:line, direction_mode:"FORWARD_ONLY" })),
  } }));
  await page.goto(base + "/");
  const markers = page.locator(".doh-map-capsule-pin,.doh-detour-symbol");
  await expect(markers).toHaveCount(9);
  await expect.poll(()=>markers.evaluateAll(items=>items.every(item=>{
    const box=item.querySelector(".doh-type-flood-wave,.doh-route-symbol")!.getBoundingClientRect();
    const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
    return hit!==null && item.contains(hit);
  }))).toBe(true);
  const lengths = await markers.evaluateAll(items=>items.map(item=>parseFloat(getComputedStyle(item).getPropertyValue("--hdms-detour-leader-length"))));
  expect(Math.max(...lengths)).toBeLessThan(Math.hypot(36,36));
});
