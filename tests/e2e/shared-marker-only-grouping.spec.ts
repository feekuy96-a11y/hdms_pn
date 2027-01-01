import { expect, test, type Locator } from "@playwright/test";
import { DEFAULT_MAP_STYLES } from "../../lib/constants";

const base = process.env.BASE_PATH || "";
const detourColor = "#6b21a8";
const floodColor = "#2563eb";
const horizontal = (lat: number) => [[101.2, lat], [101.3, lat]];
const styles = structuredClone(DEFAULT_MAP_STYLES);
Object.assign(styles.detour, { color: detourColor, pattern: "solid", animation: "none", animationEnabled: false, showArrows: true, arrowMinZoom: 10, arrowSpacingPx: 65 });
Object.assign(styles.flood, { color: floodColor, pattern: "solid", animationEnabled: false, showArrows: false });
const detour = (id: string, route_name: string, lat: number) => ({
  id, route_name, is_active: true, direction_mode: "TWO_WAY",
  coordinates_json: horizontal(lat), lon_start: 101.2, lon_end: 101.3, lat_start: lat, lat_end: lat,
  description: "ขาไป:\n1. คำแนะนำฝั่งขาไป\nขากลับ:\n1. คำแนะนำฝั่งขากลับ",
});
const flood = (id: string, eventId: string, lat: number, side: string, water_level_cm: number) => ({
  id, route_no: "43", section_name: "ช่วงทดสอบ", km_start: "97+100", km_end: "97+300", is_active: true,
  lon_start: 101.2, lon_end: 101.3, lat_start: lat, lat_end: lat, water_level_cm, traffic_status: "CLOSED",
  coordinates_json: horizontal(lat), updated_at: "2026-11-26T07:00:00.000Z",
  direction_meta: { eventId, side, roadSide: side },
});
const payload = {
  updatedAt: "2026-11-26T07:00:00.000Z",
  detourRoutes: [
    { ...detour("PAIR", "ทางเลี่ยงสองฝั่ง", 6.85), reverse_coordinates_json: horizontal(6.83).reverse() },
    { ...detour("SHARED", "ทางเลี่ยงแนวเดียว", 6.81), reverse_coordinates_json: horizontal(6.81).reverse() },
    { ...detour("ONE", "ทางเลี่ยงขาเดียว", 6.79), direction_mode: "FORWARD_ONLY" },
  ],
  floodRoutes: [
    flood("F-LEFT", "F-PAIR", 6.774, "LEFT", 30),
    flood("F-RIGHT", "F-PAIR", 6.764, "RIGHT", 40),
    flood("F-UNRELATED", "F-ANOTHER", 6.755, "LEFT", 20),
  ],
  highwayLayers: [], offices: [], timelineUpdates: [], mitigationProjects: [], mapStyles: styles,
  systemSettings: { name: "แผนที่ทดสอบ", org: "หน่วยงานทดสอบ", phone: "1586" },
};

for (const admin of [false, true]) {
  test(`${admin ? "admin" : "citizen"} groups marker buttons without dropping recorded lines or their directions`, async ({ page, isMobile }, info) => {
    const origin = new URL(info.project.use.baseURL!).origin;
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.route(/\/functions\/v1\/hdms-api\/?$/, route => route.fulfill({ json: payload }));
    await page.addInitScript(([detourInk, floodInk]) => {
      const rows = new Map<string, Set<number>>([[detourInk, new Set()], [floodInk, new Set()]]);
      document.addEventListener("hdms-test-clear-strokes", () => rows.forEach(ys => ys.clear()));
      Object.defineProperty(window, "__hdmsTestStrokeRows", { value: rows });
      const prototype = CanvasRenderingContext2D.prototype;
      const paths = new WeakMap<CanvasRenderingContext2D, number[]>();
      const { beginPath, moveTo, lineTo, stroke } = prototype;
      prototype.beginPath = function () { paths.set(this, []); beginPath.call(this); };
      prototype.moveTo = function (x, y) { paths.get(this)?.push(y); moveTo.call(this, x, y); };
      prototype.lineTo = function (x, y) { paths.get(this)?.push(y); lineTo.call(this, x, y); };
      prototype.stroke = function (...args: [path?: Path2D]) {
        const ys = paths.get(this);
        if (ys && ys.length >= 2 && ys.every(y => y === ys[0]) && this.globalAlpha > 0) {
          rows.get(String(this.strokeStyle))?.add(ys[0]);
        }
        Reflect.apply(stroke, this, args);
      };
    }, [detourColor, floodColor]);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await page.goto(base + (admin ? "/admin/" : "/"));
    const hit = (target: Locator) => isMobile ? target.tap() : target.click();
    if (admin && isMobile) await hit(page.getByRole("button", { name: "แผนที่ GIS", exact: true }));
    const map = page.locator("[data-hdms-map]");
    const layerButton = map.getByRole("button", { name: "เลเยอร์", exact: true });
    const markers = map.locator(".doh-detour-symbol");
    const floods = map.locator(".doh-map-capsule-pin");
    const popup = map.locator(".doh-detour-popup");
    const forward = popup.locator('button[id^="detour-btn-fwd-"]');
    const reverse = popup.locator('button[id^="detour-btn-rev-"]');
    const expectLines = async () => {
      // Real Leaflet canvas centerlines, instrumented before loading the portals.
      await expect.poll(() => page.evaluate(() => {
        const rows = (window as Window & { __hdmsTestStrokeRows?: Map<string, Set<number>> }).__hdmsTestStrokeRows;
        return Array.from(rows?.values() ?? [], value => value.size);
      })).toEqual([4, 3]);
      // Actual DOM arrows: paired east/west each receive one-way chevrons,
      // the coincident reverse copy still produces a single two-way row.
      await expect.poll(() => map.locator(".doh-dir-arrow-icon > div").evaluateAll(nodes => {
        const projected = new Map<number, string>();
        for (const node of nodes) {
          const y = Math.round(node.parentElement!.getBoundingClientRect().top);
          const twoWay = !!node.querySelector('path[d="M17 8l4 4-4 4"]');
          const west = (node as HTMLElement).style.transform.includes("180deg");
          projected.set(y, twoWay ? "both" : west ? "west" : "east");
        }
        return Array.from(projected).sort(([a], [b]) => a-b).map(([, value]) => value);
      })).toEqual(["east", "west", "both", "east"]);
    };

    await expect(markers).toHaveCount(3);
    await expect(floods).toHaveCount(2);
    await expect(map.locator('.doh-map-capsule-pin[aria-label*="(2 ช่วง)"]')).toHaveCount(1);
    await expectLines();

    await hit(map.getByRole("button", { name: "ทางเลี่ยง: ทางเลี่ยงสองฝั่ง", exact: true }));
    await expect(forward).toHaveAttribute("aria-pressed", "true");
    await hit(reverse);
    await expect(reverse).toHaveAttribute("aria-pressed", "true");
    await expect(popup.getByText("คำแนะนำฝั่งขากลับ")).toBeVisible();
    const nav = popup.locator("[data-map-detour-navigation]");
    await expect(nav).toHaveAttribute("data-direction", "REVERSE");
    await expect(nav).toHaveAttribute("href", /origin=6\.83(?:%2C|,)101\.3/);
    await hit(map.locator(".leaflet-popup-close-button"));

    // Press the route itself, not its group marker or arrow ornament; the
    // decorative westbound arrow is pointer-transparent and identifies the line.
    await expectLines();
    await expect(map.locator(".leaflet-popup")).toHaveCount(0);
    await expect(map.locator(".leaflet-map-pane.leaflet-pan-anim, .leaflet-map-pane.leaflet-zoom-anim")).toHaveCount(0);
    const visibleWestPoint = () => map.evaluate(root => {
      const leaf = root.querySelector(".leaflet-container");
      const canvas = leaf?.querySelector<HTMLCanvasElement>(".leaflet-overlay-pane canvas");
      const context = canvas?.getContext("2d");
      if (!leaf || !canvas || !context) return null;
      const mr = leaf.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
      if (!cr.width || !cr.height) return null;
      for (const arrow of root.querySelectorAll('.doh-dir-arrow-icon > div[style*="rotate(180.0deg)"]')) {
        const r = arrow.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (x <= Math.max(0, mr.left) || x >= Math.min(innerWidth, mr.right) ||
            y <= Math.max(0, mr.top) || y >= Math.min(innerHeight, mr.bottom) || document.elementFromPoint(x, y) !== canvas) continue;
        const cx = Math.round((x - cr.left) * canvas.width / cr.width), cy = Math.round((y - cr.top) * canvas.height / cr.height);
        if (cx < 2 || cy < 2 || cx >= canvas.width - 2 || cy >= canvas.height - 2) continue;
        const pixels = context.getImageData(cx - 2, cy - 2, 5, 5).data;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3] > 0 && Math.abs(pixels[i] - 107) < 15 && Math.abs(pixels[i + 1] - 33) < 15 && Math.abs(pixels[i + 2] - 168) < 15) return { x, y };
        }
      }
      return null;
    });
    await expect.poll(visibleWestPoint, { message: "visible unobstructed reverse detour stroke" }).not.toBeNull();
    const point = await visibleWestPoint();
    expect(point).not.toBeNull();
    const { x, y } = point!;
    if (isMobile) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    await expect(reverse).toHaveAttribute("aria-pressed", "true");
    await expect(nav).toHaveAttribute("data-direction", "REVERSE");
    await hit(map.locator(".leaflet-popup-close-button"));

    await hit(layerButton);
    const panel = map.getByRole("region", { name: "เลเยอร์และสัญลักษณ์แผนที่", exact: true });
    await hit(panel.getByText("ตั้งค่าเพิ่มเติม", { exact: true }));
    await page.evaluate(() => document.dispatchEvent(new Event("hdms-test-clear-strokes")));
    await hit(panel.getByRole("button", { name: "แยกตามทิศทาง", exact: true }));
    await hit(panel.getByRole("button", { name: "แยกช่วง", exact: true }));
    await hit(layerButton);
    await expect(markers).toHaveCount(4);
    await expect(floods).toHaveCount(3);
    await expectLines();
    await hit(map.getByRole("button", { name: "ขากลับ B → A: ทางเลี่ยงสองฝั่ง", exact: true }));
    await expect(reverse).toHaveAttribute("aria-pressed", "true");
    await expect(nav).toHaveAttribute("data-direction", "REVERSE");
  });
}

test("citizen keeps active road mask through split and grouped markers", async ({ page, isMobile, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const data = {
    ...payload,
    floodRoutes: payload.floodRoutes.map(f => f.id === "F-UNRELATED" ? { ...f, route_no: "42" } : f),
    detourRoutes: payload.detourRoutes.map(d => ({ ...d, flood_id_ref: d.id === "PAIR" ? "F-LEFT" : "F-UNRELATED" })),
  };
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route(/\/functions\/v1\/hdms-api\/?$/, route => route.fulfill({ json: data }));
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto(base + "/");
  const hit = (el: Locator) => isMobile ? el.tap() : el.click();
  const nav = page.getByRole("navigation", { name: "เมนูประชาชน" });
  const openList = async () => { if (isMobile) await hit(nav.getByRole("button", { name: "เหตุการณ์น้ำท่วม", exact: true })); };
  const openMap = async () => {
    if (isMobile) await hit(page.getByRole("button", { name: "ปิดรายการสายทาง", exact: true }));
  };
  await openList();
  const road = page.getByRole("button", { name: "ทล.43", exact: true }).filter({ visible: true });
  const filters = page.getByRole("group", { name: "ตัวกรองรายการหน้าประชาชน" }).filter({ visible: true });
  const mobileRoad = filters.getByRole("combobox", { name: "สายทาง", exact: true });
  const assertSelectedRoad = async () => {
    if (isMobile) await expect(filters.locator("select[data-hdms-select-value]")).toHaveValue("43");
    else await expect(road).toHaveAttribute("aria-pressed", "true");
  };
  if (isMobile) {
    await hit(mobileRoad);
    await hit(filters.getByRole("option", { name: "ทล.43", exact: true }));
  } else await hit(road);
  await assertSelectedRoad();
  await openMap();
  const map = page.locator("[data-hdms-map]");
  const layers = map.locator("[data-public-layer-opacities]");
  const layerButton = map.getByRole("button", { name: "เลเยอร์", exact: true });
  const panel = map.getByRole("region", { name: "เลเยอร์และสัญลักษณ์แผนที่", exact: true });
  const assertMask = async (visibleMarkers: number) => {
    await expect(map.locator(".doh-detour-symbol:visible")).toHaveCount(visibleMarkers);
    await expect(map.locator(".doh-map-capsule-pin:visible")).toHaveCount(1);
    await expect.poll(() => layers.evaluate(el => {
      const result = JSON.parse(el.getAttribute("data-public-layer-opacities") ?? "{}");
      const on = (record: Record<string, number | boolean> = {}) => Object.keys(record).filter(k => Boolean(record[k])).sort();
      return [on(result.floods), on(result.detours), on(result.interactive?.detours)];
    })).toEqual([["F-LEFT", "F-RIGHT"], ["PAIR"], ["PAIR"]]);
    await expect.poll(() => map.locator(".doh-dir-arrow-icon:visible > div").evaluateAll(nodes => {
      const projected = new Map<number, string>();
      for (const node of nodes) {
        const y = Math.round(node.parentElement!.getBoundingClientRect().top);
        projected.set(y, (node as HTMLElement).style.transform.includes("180deg") ? "west" : "east");
      }
      return Array.from(projected).sort(([a], [b]) => a-b).map(([, direction]) => direction);
    })).toEqual(["east", "west"]);
    await expect(map.locator(".doh-detour-popup:visible")).toHaveCount(0);
  };
  await assertMask(1);
  await hit(layerButton);
  await hit(panel.getByText("ตั้งค่าเพิ่มเติม", { exact: true }));
  await hit(panel.getByRole("button", { name: "แยกตามทิศทาง", exact: true }));
  await hit(layerButton);
  await assertMask(2);
  await hit(layerButton);
  const grouped = panel.getByRole("button", { name: "รวมทางเลี่ยง", exact: true });
  if (!(await grouped.isVisible())) await hit(panel.getByText("ตั้งค่าเพิ่มเติม", { exact: true }));
  await hit(grouped);
  await hit(layerButton);
  await assertMask(1);
  await openList();
  await assertSelectedRoad();
});
