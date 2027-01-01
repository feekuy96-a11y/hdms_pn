import { openAdminEditor } from "./helpers/admin-editor";
import { test, expect, type Locator } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  decodeGooglePolyline,
  findNearestHighwayFromLayers,
  generateAutoDetourAdvice,
  resetGoogleRouteBreaker,
  selectRouteCornerWaypoints,
} from "../../lib/gis-utils";
import { resetAreaLookup, resolveArea } from "../../lib/area-lookup";
import { fetchOsrmWithFailover, resetOsrmClient } from "../../lib/osrm-client";
import { sampleWaypointsForGoogleMaps } from "../../lib/detour-navigation";
import { formatGeneratedDetourStep, getDetourTimelinePresentation, stepRepeatsRouteTotal } from "../../lib/detour-presentation";
import { buildMapDetourEndpointPopup, getPublicDetourEndpointLabel } from "../../components/map/longdo-map-popups";
import { resolveDetourPhotoPointCoords } from "../../components/map/longdo-layer-builders";
import type { SystemDataPayload } from "../../db/default-data";

const baseHighwayNetwork = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "public/data/highway-base-network.json"), "utf8")
);

function baseHighwayNetworkResponse(url: string): Response | null {
  if (url !== "/data/highway-base-network.json") return null;
  return new Response(JSON.stringify(baseHighwayNetwork), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

test.describe("Public detour endpoints on mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  const updatedAt = "2026-11-24T06:00:00.000Z";
  const photoUrl = "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=";
  const payload: SystemDataPayload = {
    updatedAt,
    floodRoutes: [],
    detourRoutes: [{
      id: "D-ENDPOINT-TEST",
      flood_id_ref: null,
      route_name: "ทางเลี่ยงทดสอบ A/B",
      direction_mode: "TWO_WAY",
      lat_start: 6.78121,
      lon_start: 101.13121,
      lat_end: 6.81132,
      lon_end: 101.17132,
      coordinates_json: [[101.13, 6.78], [101.145, 6.795], [101.17, 6.81]],
      reverse_coordinates_json: [[101.17, 6.81], [101.15, 6.796], [101.13, 6.78]],
      description: "ขาไป:\n1. จุด A\n2. ผ่านสะพาน\n3. จุด B\nขากลับ:\n1. จุด B\n2. ผ่านสะพาน\n3. จุด A",
      is_active: true,
      updated_at: updatedAt,
      detour_meta: {
        start_point_photo: { url: photoUrl, caption: "เข้าทางเลี่ยงที่แยกหน้าโรงเรียน ".repeat(8), lat: 6.782, lon: 101.132, subdistrict: "บานา", district: "เมืองปัตตานี", province: "ปัตตานี" },
        end_point_photo: { url: photoUrl + "#B", caption: "กลับเข้าสู่ทางหลวงที่แยกตลาด ".repeat(8), lat: 6.81132, lon: 101.17132, subdistrict: "ตาเซะ", district: "เมืองยะลา", province: "ยะลา" },
      },
    }],
    timelineUpdates: [],
    mitigationProjects: [],
    highwayLayers: [],
    offices: [],
    mapStyles: null,
    systemSettings: { name: "HDMS Test", desc: "ระบบเฝ้าระวังน้ำท่วม", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
  };

  test("legacy endpoint pin uses the stored photo pair, then the snapped endpoint, without mixing coordinates", () => {
    const row = payload.detourRoutes[0];
    const line: [number, number][] = [[101.13, 6.78], [101.17, 6.81]];
    const result = resolveDetourPhotoPointCoords({
      ...row, lat_start: 0, lon_end: 0,
      detour_meta: { ...row.detour_meta, end_point_photo: {} },
    }, line);
    expect(result).toEqual({ start: { lat: 6.782, lon: 101.132 }, end: { lat: 6.81, lon: 101.17 } });
  });

  test("detour overview text, symbols and direction controls contrast in both themes", async ({ page }) => {
    const withDistances = structuredClone(payload);
    withDistances.detourRoutes[0].description = [
      "ขาไป:", "1. จุดเริ่มต้น: แยก A", "2. เลี้ยวซ้ายผ่านสะพาน (ระยะทาง 350 ม.)", "3. จุดสิ้นสุด: แยก B",
      "ขากลับ:", "1. จุดเริ่มต้น: แยก B", "2. เลี้ยวขวาผ่านสะพาน (ระยะทาง 1.25 กม.)", "3. จุดสิ้นสุด: แยก A",
    ].join("\n");
    await page.route("**/functions/v1/hdms-api", route => route.fulfill({ json: withDistances }));
    await page.goto(`${process.env.BASE_PATH || ""}/`);

    const popup = page.locator(".doh-detour-popup");
    const forward = popup.locator('button[id^="detour-btn-fwd-"]');
    const reverse = popup.locator('button[id^="detour-btn-rev-"]');
    const ratio = (locator: Locator, part: "color" | "stroke" | "fill" | "edge" = "color") =>
      locator.evaluate((el, property) => {
        const style = getComputedStyle(el);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d")!;
        const luminance = (color: string) => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
          const linear = (v: number) => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
          return { value: .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b), a };
        };
        let surface = property === "edge" ? el.parentElement : el as Element | null;
        while (surface && luminance(getComputedStyle(surface).backgroundColor).a === 0) {
          surface = surface.parentElement;
        }
        if (!surface) throw new Error("No opaque background for contrast measurement");
        const bg = luminance(getComputedStyle(surface).backgroundColor);
        const fg = luminance(property === "edge" ? style.borderTopColor : style[property]);
        if (bg.a !== 255 || fg.a !== 255) throw new Error("Contrast test expects opaque colors");
        return (Math.max(bg.value, fg.value) + .05) / (Math.min(bg.value, fg.value) + .05);
      }, part);

    for (const theme of ["light", "dark"] as const) {
      if (theme === "dark") {
        await page.getByRole("button", { name: "เปิดธีมมืด" }).click();
      }
      await expect(page.locator(".citizen-ui")).toHaveAttribute("data-citizen-theme", theme);
      await page.locator(".doh-detour-symbol").press("Enter");
      const close = page.getByRole("button", { name: "Close popup", exact: true });
      await expect(close).toHaveCSS("border-top-width", "0px");
      await expect(close).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      const closeBox = (await close.boundingBox())!;
      const badge = (await popup.locator(".doh-detour-mode-badge").boundingBox())!;
      expect(badge.x + badge.width).toBeLessThanOrEqual(closeBox.x);
      for (const direction of [forward, reverse]) {
        await expect(direction).toHaveCSS("transition-property", "box-shadow");
        await direction.click();
        await expect(direction).toHaveAttribute("aria-pressed", "true");

        const distanceBadge = popup.locator(".hdms-guide-badge:visible").first();
        await expect(distanceBadge).toHaveText(direction === forward ? "350.00 ม." : "1.25 กม.");
        const text = [
          popup.getByRole("heading", { name: "เส้นทางเลี่ยง", exact: true }),
          popup.locator(".hdms-guide-title:visible").first(),
          popup.locator(".hdms-guide-copy:visible").first(),
          distanceBadge,
          popup.locator(".doh-detour-nav-sub"),
          forward,
          reverse,
        ];
        for (const label of text) expect(await ratio(label), theme + " text: " + await label.innerText()).toBeGreaterThanOrEqual(4.5);
        const startIcon = popup.locator('.hdms-guide-icon[fill="currentColor"]:visible').first();
        const turnIcon = popup.locator('.hdms-guide-icon[stroke="currentColor"]:visible').first();
        for (const [symbol, channel] of [[startIcon, "fill"], [turnIcon, "stroke"],
          [popup.locator(".hdms-guide-icon-tile svg"), "stroke"],
          [popup.locator(".hdms-guide-accent[stroke]"), "stroke"]] as const) {
          expect(await ratio(symbol, channel), theme + " icon").toBeGreaterThanOrEqual(3);
        }
        expect(await ratio(forward, "edge"), theme + " forward button edge").toBeGreaterThanOrEqual(3);
        expect(await ratio(reverse, "edge"), theme + " reverse button edge").toBeGreaterThanOrEqual(3);
      }
      await expect(page.locator(".leaflet-tile-pane").first()).toHaveCSS("filter", "none");
      await page.locator(".leaflet-popup-close-button").click();
    }
  });

  test("floating route-list button follows the theme rather than staying dark", async ({ page, isMobile }) => {
    test.skip(isMobile, "The floating route-list control only appears on desktop.");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route("**/functions/v1/hdms-api", route => route.fulfill({ json: payload }));
    await page.goto(`${process.env.BASE_PATH || ""}/`);
    const collapse = page.getByRole("button", { name: "ย่อรายการสายทาง" });
    const expand = page.getByRole("button", { name: "แสดงรายการสายทาง" });
    // Keyboard activation leaves the in-place toggle unhovered for the resting palette check.
    await collapse.press("Enter");
    await expect(expand).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(expand).toHaveCSS("color", "rgb(23, 53, 74)");
    await page.getByRole("button", { name: "เปิดธีมมืด" }).click();
    await expect(expand).toHaveCSS("background-color", "rgb(26, 45, 62)");
    await expect(expand).toHaveCSS("color", "rgb(244, 248, 250)");
    await expand.click();
    await expect(collapse).toBeVisible();
  });

  test("endpoint guide does not borrow missing return instructions or invent a second step", () => {
    const route = { ...payload.detourRoutes[0], description: "1. เลี้ยวซ้ายผ่านโรงเรียน" };
    const pin = { lat: route.lat_start, lon: route.lon_start };
    // Public instructions follow the physical marker: open B to test missing B → A advice.
    const render = (direction: "FORWARD" | "REVERSE") => {
      const point = direction === "FORWARD" ? "START" : "END";
      const marker = point === "START" ? pin : { lat: route.lat_end, lon: route.lon_end };
      return buildMapDetourEndpointPopup(route, point, null, direction, [], marker, true);
    };
    expect(render("FORWARD")).toContain('data-guidance-maneuver="turn_left"');
    expect(render("FORWARD")).toContain('hdms-guide-action">เลี้ยวซ้าย</strong>');
    expect(render("FORWARD")).toContain("data-guide-body>ผ่านโรงเรียน</span>");
    expect(render("FORWARD").match(/doh-detour-step-title/g)).toHaveLength(1);
    expect(render("REVERSE")).toContain("ยังไม่มีคำแนะนำเลี้ยวทีละขั้นสำหรับทิศทางขากลับ");
    expect(render("REVERSE")).not.toContain("เลี้ยวซ้ายผ่านโรงเรียน");
    expect(buildMapDetourEndpointPopup({ ...route, description: "" }, "START", null, "FORWARD", [], pin, true)).not.toContain("doh-detour-step-title");
  });

  test("saved headings, details and icons describe the same maneuver in the chosen direction", () => {
    const forward = [
      "1. จุดเริ่มต้น: บริเวณ ทล.42 เลี้ยวเข้าทางเลี่ยง ปน.2016",
      "2. ตรงไป ตามทางหลวงชนบท ปน.2016 (ระยะทาง 13.1 กม.)",
      "3. เลี้ยวซ้ายเข้าสู่ถนนข้างวงเวียน",
      "4. เมื่อถึงวงเวียน ให้ใช้ทางออกที่ 2",
      "5. จุดสิ้นสุด: บรรจบ ทล.4061 สัญจรต่อได้ตามปกติ",
    ].join("\n");
    const reverse = [
      "1. จุดเริ่มต้น: บริเวณ ทล.4061",
      "2. เลี้ยวขวาผ่านจุดกลับรถ",
      "3. กลับรถเข้าสู่ถนนบริการ",
      "4. ตรวจสภาพทางก่อนเดินทาง",
      "5. จุดสิ้นสุด: บรรจบ ทล.42",
    ].join("\n");
    const latest = getDetourTimelinePresentation(forward).steps;
    expect(latest.map(step => [step.title, step.iconType])).toEqual([
      ["จุดเริ่มต้น", "start"], ["ตรงไป", "straight"], ["เลี้ยวซ้าย", "turn_left"],
      ["เมื่อถึงวงเวียน", "roundabout"], ["จุดสิ้นสุด", "end"],
    ]);
    expect(latest[1]).toMatchObject({ detail: "ตามทางหลวงชนบท ปน.2016", badge: "13.1 กม." });
    expect(latest[3].detail).toBe("ให้ใช้ทางออกที่ 2");
    expect(latest[4].detail).toBe("บรรจบ ทล.4061 สัญจรต่อได้ตามปกติ");
    expect(getDetourTimelinePresentation(reverse).steps.map(step => step.iconType)).toEqual([
      "start", "turn_right", "uturn", "instruction", "end",
    ]);
    expect(getDetourTimelinePresentation("1. จุด A\n2. ผ่านสะพาน\n3. จุด B").steps.map(step => step.iconType))
      .toEqual(["start", "instruction", "end"]);
    expect(getDetourTimelinePresentation("1. ข้อสังเกต: ร้านก่อนวงเวียน").steps[0].iconType).toBe("instruction");
    expect(getDetourTimelinePresentation("1. ตรงไป\n2. เลี้ยวขวา").steps[1].iconType).toBe("turn_right");

    const route = { ...payload.detourRoutes[0], description: `=== ทิศทางขาไป: จุด A → จุด B ===\n${forward}\n=== ทิศทางขากลับ: จุด B → จุด A ===\n${reverse}` };
    const pin = { lat: route.lat_start, lon: route.lon_start };
    const html = (direction: "FORWARD" | "REVERSE") => buildMapDetourEndpointPopup(
      route, direction === "FORWARD" ? "START" : "END", null, direction, [],
      direction === "FORWARD" ? pin : { lat: route.lat_end, lon: route.lon_end }, true
    );
    expect(html("FORWARD")).toContain('data-guidance-maneuver="turn_left"');
    expect(html("FORWARD")).not.toContain('data-guidance-maneuver="turn_right"');
    expect(html("REVERSE")).toContain('data-guidance-maneuver="turn_right"');
    expect(html("REVERSE")).not.toContain('data-guidance-maneuver="turn_left"');
  });

  test("canonical automatic text and legacy display keep total distance separate", () => {
    expect(formatGeneratedDetourStep("สุดทาง เลี้ยวซ้ายเข้าสู่ ปน.2016")).toBe("เลี้ยวซ้าย: ที่ปลายถนน เข้าสู่ ปน.2016");
    expect(formatGeneratedDetourStep("เมื่อถึงวงเวียน ให้ใช้ทางออกที่ 2")).toBe("เข้าสู่วงเวียน: ให้ใช้ทางออกที่ 2");
    expect(formatGeneratedDetourStep("ใช้ทางออก: ตามป้ายไปยังถนนสายหลัก")).toBe("ใช้ทางออก: ตามป้ายไปยังถนนสายหลัก");
    expect(formatGeneratedDetourStep("กลับรถเข้าสู่ทางขนาน")).toBe("กลับรถ: เข้าสู่ทางขนาน");
    expect(stepRepeatsRouteTotal(13_100, 13_100)).toBe(true);
    expect(stepRepeatsRouteTotal(350, 13_100)).toBe(false);
    const legacy = getDetourTimelinePresentation([
      "1. จุดเริ่มต้น: ทล.42 กม. 104+850",
      "2. ตรงไป ตาม ปน.2016 (ระยะทาง 13.1 กม.)",
      "3. จุดสิ้นสุด: ทล.4061",
      "- รวมระยะทางเลี่ยง: 13.1 กม.",
    ].join("\n"));
    expect(legacy.totalDistanceFormatted).toBe("13.1");
    expect(legacy.steps.map(step => step.badge)).toEqual(["กม. 104+850", "", ""]);
    expect(legacy.steps[0].detail).toBe("ทล.42");
    const withDepartureDistance = getDetourTimelinePresentation(
      "1. จุดเริ่มต้น: ตาม ปน.2003 (ระยะทาง 5.0 กม.)\n2. เลี้ยวขวา: ที่แยก\n3. จุดสิ้นสุด: ถนนหลัก", 7000,
    );
    expect(withDepartureDistance.steps[0]).toMatchObject({
      title: "จุดเริ่มต้น", detail: "ตาม ปน.2003 (ระยะทาง 5.0 กม.)", badge: "",
    });
  });

  for (const portal of ["public", "admin"] as const) {
    test(`shared endpoint photo card matches the reference structure in ${portal}`, async ({ page, isMobile, baseURL }, testInfo) => {
      test.skip(!isMobile, "The screenshots target the mobile layout.");
      await page.emulateMedia({ reducedMotion: "reduce" });
      const data = structuredClone(payload);
      data.detourRoutes[0].route_name = "จุดทดสอบทางเลี่ยง ทล.43";
      data.detourRoutes[0].description = [
        "ขาไป:", "1. จุดเริ่มต้น: กลับรถ ทล.42 (กม.103+200)", "2. ผ่านสะพาน", "3. จุดสิ้นสุด: บรรจบ ทล.42 ที่ กม.104+850",
        "ขากลับ:", "1. จุดเริ่มต้น: กลับรถ ทล.42 ที่ กม.104+850", "2. ผ่านสะพาน", "3. จุดสิ้นสุด: บรรจบ ทล.42 (กม.103+200)",
      ].join("\n");
      const photo = (end: boolean) => ({
        url: new URL("/demo-endpoint-landmark.svg", baseURL!).href,
        caption: end ? "กลับเข้าสู่ทางหลวงที่แยกตลาด" : "เข้าทางเบี่ยงบริเวณจุดกลับรถ ทล.43 ที่ กม.75+750 เพื่อมุ่งหน้าไปมะพร้าวต้นเดียว",
        subdistrict: "ท่ากำชำ", district: "หนองจิก", province: "ปัตตานี",
      });
      data.detourRoutes[0].detour_meta = {
        start_point_photo: photo(false), end_point_photo: photo(true),
        forward_duration_s: 2040, reverse_duration_s: 360, road_condition: "ผิวลาดยาง ระวังทางแคบ",
      };
      await page.route("**/demo-endpoint-landmark.svg", route => route.fulfill({
        contentType: "image/svg+xml",
        body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect width="640" height="360" fill="#b6dcf1"/>
          <path d="M0 142 120 86 217 133 331 71 433 113 546 91 640 146V360H0Z" fill="#5d9a6f"/>
          <path d="M0 181q157-72 299-21t341-15v215H0Z" fill="#71994c"/>
          <path d="M324 154h36l272 206H7Z" fill="#344658"/><path d="M324 154 7 360m353-206 272 206" stroke="#d9e7e5" stroke-width="7"/>
          <path d="M341 171l-4 19m-3 19l-7 30m-6 25-11 51" stroke="#f7ede1" stroke-width="7"/>
          <path d="M135 236v-78m370 77v-90" stroke="#415865" stroke-width="5"/><rect x="105" y="154" width="61" height="28" rx="6" fill="#195c56"/><rect x="475" y="145" width="61" height="28" rx="6" fill="#195c56"/>
          <text x="320" y="338" text-anchor="middle" fill="white" font-family="sans-serif" font-size="18">TEST LANDMARK</text></svg>`,
      }));
      const origin = new URL(baseURL!).origin;
      await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.fallback() : route.abort());
      await page.route("**/functions/v1/hdms-api", route => route.fulfill({ json: data }));
      await page.goto(`${process.env.BASE_PATH || ""}/${portal === "admin" ? "admin/" : ""}`);
      if (portal === "admin") await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
      await page.locator(".doh-detour-symbol").first().press("Enter");
      await page.locator(".doh-detour-popup").getByRole("button", { name: "ดูตำแหน่งบนแผนที่", exact: true }).click();
      await expect(page.getByTestId(portal === "admin" ? "admin-gis-focus-exit-bar" : "gis-focus-mode-bar")).toBeVisible();
      // Let focus entry finish moving the map before activating its endpoint.
      await page.waitForTimeout(650);
      const point = portal === "admin" ? "end" : "start";
      await page.locator(`.hdms-focus-endpoint.doh-detour-photo-${point}`).press("Enter");
      const popup = page.locator(".hdms-endpoint-card");
      await expect(popup.locator(".hdms-endpoint-detail")).toHaveCount(3);
      await expect(popup.locator(".hdms-endpoint-header")).toContainText(portal === "admin" ? "จุด B" : "จุด A");
      const contrast = await popup.locator(".hdms-endpoint-pin svg").evaluate(svg => {
        const pin = svg.querySelector("path")!;
        const letter = svg.querySelector("text")!;
        const luminance = (color: string) => (color.match(/\d+(?:\.\d+)?/g) || []).slice(0, 3)
          .reduce((sum, c, i) => {
            const x = Number(c) / 255;
            return sum + (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i];
          }, 0);
        const fg = luminance(getComputedStyle(letter).fill);
        const bg = luminance(getComputedStyle(pin).fill);
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      });
      expect(contrast).toBeGreaterThanOrEqual(4.5);
      await expect(popup.locator("[data-endpoint-locality]")).toHaveText("ต.ท่ากำชำ อ.หนองจิก จ.ปัตตานี");
      await expect(popup.locator("[data-endpoint-coordinate]")).toHaveText(/พิกัด: 6\.\d{6}, 101\.\d{6}/);
      await expect(popup.locator(".citizen-endpoint-caption")).toHaveText(photo(portal === "admin").caption);
      const photoButton = popup.getByRole("button", { name: /เปิดภาพขนาดเต็ม/ });
      await expect.poll(() => photoButton.locator("img").evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      const nav = popup.getByRole("link", { name: /^ดูบน Google Map(?: |$)/ });
      await expect(nav).toHaveAttribute("href", /^https:\/\/www.google.com\/maps\/dir/);
      await expect(nav).toBeInViewport();
      if (portal === "public") await expect(popup.getByRole("button", { name: "ดูตำแหน่งบนแผนที่" })).toBeInViewport();
      await expect(popup.getByRole("button", { name: "ดูคำแนะนำทางเลี่ยง" })).toHaveCount(0);
      const close = page.getByRole("button", { name: "Close popup", exact: true });
      await expect(close).toBeInViewport();
      const guide = popup.locator("[data-endpoint-guide]");
      await expect(guide).toContainText(portal === "admin" ? "ขากลับ B → A" : "ขาไป A → B");
      if (portal === "public") await expect(guide).toContainText("ผ่านสะพาน");
      await expect(guide.getByRole("listitem")).toHaveCount(3);
      const rows = guide.getByRole("listitem");
      await expect(rows.nth(0).locator(".doh-detour-step-badge")).toHaveText(portal === "admin" ? "กม. 104+850" : "กม. 103+200");
      await expect(rows.nth(2).locator(".doh-detour-step-badge")).toHaveText(portal === "admin" ? "กม. 103+200" : "กม. 104+850");
      await expect(rows.nth(0).locator(".doh-detour-step-detail")).toHaveText("กลับรถ ทล.42");
      await expect(rows.nth(2).locator(".doh-detour-step-detail")).toHaveText("บรรจบ ทล.42");
      const scrollRegion = popup.getByRole("region", { name: "รายละเอียดจุดและคำแนะนำทางเลี่ยง" });
      await scrollRegion.press("End");
      await expect.poll(() => scrollRegion.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      await expect(guide.getByText("สภาพเส้นทาง", { exact: true })).toBeInViewport();
      await expect(guide.getByText("ระยะทางรวม", { exact: true })).toBeAttached();
      const estimate = guide.locator("[data-detour-estimate]");
      await expect(estimate).toHaveText(portal === "admin" ? "ประมาณ 6 นาที" : "ประมาณ 34 นาที");
      const metricsFit = await estimate.evaluate(el => {
        const card = el.closest(".doh-detour-metric-card")!;
        const bounds = card.getBoundingClientRect();
        const other = card.previousElementSibling!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        return {
          fits: text.left >= bounds.left && text.right <= bounds.right,
          singleLine: range.getClientRects().length === 1,
          equalHeight: Math.abs(bounds.height - other.height) <= 1,
          equalWidth: Math.abs(bounds.width - other.width) <= 1,
        };
      });
      expect(metricsFit).toEqual({ fits: true, singleLine: true, equalHeight: true, equalWidth: true });
      await expect(guide.getByText("ผิวลาดยาง ระวังทางแคบ", { exact: true })).toBeVisible();
      await expect(nav).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath(`endpoint-guide-${portal}.png`), animations: "disabled" });
      await scrollRegion.evaluate(el => { el.scrollTop = 0; });
      // Capture after the one-time popup reveal, not mid-animation.
      await page.waitForTimeout(650);
      await expect.poll(() => popup.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const heading = el.querySelector("h3")!.getBoundingClientRect();
        const hit = document.elementFromPoint(heading.x + Math.min(20, heading.width / 2), heading.y + heading.height / 2);
        const map = el.closest(".leaflet-container")!.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.top >= map.top &&
          rect.bottom <= map.bottom && Boolean(hit && el.contains(hit));
      })).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`endpoint-${portal}.png`), animations: "disabled" });
      await photoButton.click();
      if (portal === "public") await expect(page.getByRole("dialog", { name: "ภาพถ่ายสถานการณ์ขนาดเต็ม" })).toBeVisible();
      else await expect(page.locator('[data-hdms-popup="photo"]')).toBeVisible();
    });
  }

  test("public endpoint wording stays neutral when requested travel direction is unavailable", () => {
    const route = payload.detourRoutes[0];
    const forward = { ...route, direction_mode: "FORWARD_ONLY" } as const;
    const reverse = { ...route, direction_mode: "REVERSE_ONLY" } as const;
    expect(getPublicDetourEndpointLabel(forward, "END", "FORWARD"))
      .toEqual({ title: "จุด B", trip: "จุดสิ้นสุดขาไป (A → B)" });
    expect(getPublicDetourEndpointLabel(reverse, "END", "REVERSE"))
      .toEqual({ title: "จุด B", trip: "จุดเริ่มต้นขากลับ (B → A)" });
    expect(getPublicDetourEndpointLabel(forward, "END", "REVERSE"))
      .toEqual({ title: "จุด B", trip: "ยังไม่ยืนยันทิศทาง" });
    expect(getPublicDetourEndpointLabel({ ...route, direction_mode: undefined }, "START", "FORWARD"))
      .toEqual({ title: "จุด A", trip: "ยังไม่ยืนยันทิศทาง" });
  });

  for (const scenario of [
    { trip: "ขาไป A → B", focus: "ขาไป (A → B)" },
    { trip: "ขากลับ B → A", focus: "ขากลับ (B → A)" },
  ]) {
    test(`endpoint popup and marker names agree with ${scenario.trip} at 390×844`, async ({ page, isMobile }) => {
      test.skip(!isMobile, "Runs in the mobile browser project.");
      await page.route("**/functions/v1/hdms-api", route => route.fulfill({ json: payload }));
      await page.goto(`${process.env.BASE_PATH || ""}/`);

      await page.locator(".doh-detour-symbol").press("Enter");
      const overview = page.locator(".doh-detour-popup");
      await overview.locator(scenario.trip.startsWith("ขากลับ") ? 'button[id^="detour-btn-rev-"]' : 'button[id^="detour-btn-fwd-"]').click();
      await overview.getByRole("button", { name: "ดูตำแหน่งบนแผนที่", exact: true }).click();
      await expect(page.getByTestId("gis-focus-mode-bar")).toContainText(scenario.focus);

      for (const [letter, pin, role] of [
        ["A", "start", "ต้นทาง A → B"],
        ["B", "end", "ต้นทาง B → A"],
      ] as const) {
        const marker = page.locator(`.hdms-focus-endpoint.doh-detour-photo-${pin}`);
        await expect(marker).toBeVisible();
        // Continue with the popup checks even if the marker still exposes only its icon text.
        await expect.soft(marker, `marker ${letter} should name the point and its travel role`)
          .toHaveAccessibleName(new RegExp(`(?=.*\\b${letter}\\b)(?=.*${role})`), { timeout: 1000 });
        await marker.press("Enter");
        const savedIdentity = `จุด ${letter}`;
        const popup = page.getByRole("region", { name: savedIdentity, exact: true });
        await expect(popup.getByRole("heading", { name: savedIdentity, exact: true })).toBeVisible();
        await expect(popup.locator(".citizen-endpoint-trip-direction")).toHaveText(role);
        await expect(popup.locator("[data-endpoint-coordinate]")).toHaveText(letter === "A" ? "พิกัด: 6.781210, 101.131210" : "พิกัด: 6.811320, 101.171320");
        await expect(popup.locator("[data-endpoint-locality]")).toHaveText(letter === "A" ? "ต.บานา อ.เมืองปัตตานี จ.ปัตตานี" : "ต.ตาเซะ อ.เมืองยะลา จ.ยะลา");
        await expect(popup.locator(".citizen-endpoint-caption")).toContainText(letter === "A" ? "หน้าโรงเรียน" : "แยกตลาด");
        await expect(popup.locator("[data-endpoint-photo] img")).toHaveAttribute("src", letter === "A" ? photoUrl : photoUrl + "#B");
        const frame = page.locator(".leaflet-popup-content-wrapper").filter({ has: popup });
        await expect.poll(() => frame.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const viewport = document.documentElement.clientWidth;
          const card = element.querySelector<HTMLElement>("[data-detour-endpoint]")!;
          return viewport === 390 && box.width <= viewport - 24 + 0.5
            && box.left >= -0.5 && box.right <= viewport + 0.5
            && card.scrollWidth <= card.clientWidth + 1
            && document.documentElement.scrollWidth <= viewport + 1;
        }), { message: `point ${letter} popup fits inside the mobile viewport without horizontal overflow` }).toBe(true);
        await page.locator(".leaflet-popup-close-button").click();
        await expect(popup).toHaveCount(0);
      }
    });
  }
});

test("admin keeps A and B independent and ignores a stale pin lookup or unverified area", async ({ page }) => {
  let boundaryRequested = false;
  const geocodeCalls: string[] = [];
  let releaseLookup!: () => void;
  const holdLookup = new Promise<void>((resolve) => { releaseLookup = resolve; });
  await page.route("**/functions/v1/hdms-api", (route) => {
    const { action } = route.request().postDataJSON();
    if (/Geocode/.test(action)) geocodeCalls.push(action);
    if (/^get/.test(action)) return route.fulfill({ json: { floodRoutes: [], detourRoutes: [], offices: [], highwayLayers: [], timelineUpdates: [], mitigationProjects: [], systemSettings: {} } });
    return route.abort();
  });
  await page.route("**/data/highway-base-network.json", async (route) => {
    boundaryRequested = true;
    await holdLookup;
    return route.fulfill({ json: baseHighwayNetwork });
  });
  await page.goto(`${process.env.BASE_PATH || ""}/admin/`);
  await openAdminEditor(page, "detour");
  const a = page.getByLabel("พิกัดจุด A", { exact: true });
  const b = page.getByLabel("พิกัดจุด B", { exact: true });
  const set = async (input: Locator, value: string) => { await input.fill(value); await input.blur(); };
  try {
    await set(a, "6.852110, 101.489043");
    await expect.poll(() => boundaryRequested).toBe(true);
    await page.getByLabel(/ตำบลภาพ.*A/).fill("ชื่อตรวจทานของหมุดเดิม");
    await set(a, "6.94, 101.66");
    await set(b, "6.718100, 101.419500");
    releaseLookup();
    const tabs = page.getByRole("tablist", { name: "เลือกจุดต้นทางหรือปลายทางของทางเลี่ยง" });
    await tabs.getByRole("tab", { name: /จุด B/ }).click();
    await expect(page.getByLabel(/ตำบลภาพ.*B/)).toHaveValue("มายอ");
    await expect(page.getByLabel(/อำเภอภาพ.*B/)).toHaveValue("มายอ");
    await expect(page.getByLabel(/จังหวัดภาพ.*B/)).toHaveValue("ปัตตานี");
    await tabs.getByRole("tab", { name: /จุด A/ }).click();
    await expect(page.getByLabel(/ตำบลภาพ.*A/)).toHaveValue("");
    await expect(page.getByLabel(/จังหวัดภาพ.*A/)).toHaveValue("");
    await page.getByLabel(/ตำบลภาพ.*A/).fill("ชื่อตรวจทานของหมุดใหม่");
    await tabs.getByRole("tab", { name: /จุด B/ }).click();
    await expect(page.getByLabel(/ตำบลภาพ.*B/)).toHaveValue("มายอ");
    await tabs.getByRole("tab", { name: /จุด A/ }).click();
    await expect(page.getByLabel(/ตำบลภาพ.*A/)).toHaveValue("ชื่อตรวจทานของหมุดใหม่");
    expect(geocodeCalls).toEqual([]);
  } finally {
    releaseLookup();
  }
});

test.describe("Hybrid Google Maps Lookup & Detour Navigation", () => {
  const origEnvUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const origEnvKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  test.beforeEach(() => {
    resetAreaLookup();
    resetGoogleRouteBreaker();
    process.env.NEXT_PUBLIC_SUPABASE_URL = origEnvUrl || "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = origEnvKey || "sb_publishable_test_key";
  });

  test.afterEach(() => {
    if (origEnvUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = origEnvUrl;
    if (origEnvKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = origEnvKey;
  });

  test("selects sharp corner turns chronologically instead of uniform array slices", () => {
    // Straight stretch 1 (15 pts north), 90-deg corner 1, straight stretch 2 (15 pts east), 90-deg corner 2, stretch 3 north
    const coords: [number, number][] = [];
    for (let i = 0; i <= 14; i++) coords.push([101.20, 6.80 + i * 0.001]);
    // Corner 1 at [101.20, 6.814] -> goes east
    for (let i = 1; i <= 14; i++) coords.push([101.20 + i * 0.001, 6.814]);
    // Corner 2 at [101.214, 6.814] -> goes north
    for (let i = 1; i <= 14; i++) coords.push([101.214, 6.814 + i * 0.001]);

    const corners = selectRouteCornerWaypoints(coords, 2);
    expect(corners).toEqual([
      [101.20, 6.814],
      [101.214, 6.814],
    ]);

    const gmapsSampled = sampleWaypointsForGoogleMaps(coords, 2);
    expect(gmapsSampled).toEqual(corners);
  });

  test("decodes standard 1e5 Google Encoded Polyline to [lon, lat] pairs", () => {
    const decoded = decodeGooglePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
    expect(decoded.length).toBe(3);
    expect(decoded[0][0]).toBeCloseTo(-120.2, 4);
    expect(decoded[0][1]).toBeCloseTo(38.5, 4);
    expect(decoded[1][0]).toBeCloseTo(-120.95, 4);
    expect(decoded[1][1]).toBeCloseTo(40.7, 4);
    expect(decoded[2][0]).toBeCloseTo(-126.453, 3);
    expect(decoded[2][1]).toBeCloseTo(43.252, 3);
  });

  test("findNearestHighwayFromLayers uses true segment distance, 35m cutoff, and keeps rural prefixes", () => {
    const layers = [
      {
        layer_id: "L-RURAL",
        layer_name: "ทางหลวงชนบท ปน.2010",
        geojson_data: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: {
                type: "LineString",
                // ~2 km straight horizontal line; vertices are far from midpoint [101.21, 6.85]
                coordinates: [
                  [101.20, 6.85],
                  [101.22, 6.85],
                ],
              },
            },
          ],
        },
      },
    ];

    // 10m away from segment midpoint -> matched and keeps ปน.2010 (never ทล.2010)
    const hit = findNearestHighwayFromLayers([101.21, 6.8501], layers);
    expect(hit).not.toBeNull();
    expect(hit?.code).toBe("ปน.2010");
    expect(hit?.label).toContain("ปน.2010");
    expect(hit?.label).not.toContain("ทล.2010");

    // 110m away from segment -> outside default 35m cutoff
    const miss = findNearestHighwayFromLayers([101.21, 6.851], layers);
    expect(miss).toBeNull();

    // Production MAIN_HIGHWAY single-layer shape: route_no & route_name live in feature.properties
    const prodLayers = [
      {
        layer_id: "MAIN_HIGHWAY",
        layer_name: "ทางหลวง",
        geojson_data: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: { route_no: "418", route_name: "งาแม่ - ยุโป" },
              geometry: {
                type: "LineString",
                coordinates: [
                  [101.20, 6.82],
                  [101.22, 6.82],
                ],
              },
            },
          ],
        },
      },
    ];
    const prodHit = findNearestHighwayFromLayers([101.21, 6.8201], prodLayers);
    expect(prodHit?.code).toBe("418");
    expect(prodHit?.label).toBe("ทล.418 (งาแม่ - ยุโป)");
  });

  test("Google Routes proxy generates Thai advice when its polyline matches the selected route and preserves via waypoints", async () => {
    const originalFetch = globalThis.fetch;
    let single = false;
    const drawn: [number, number][] = [[101.48904, 6.85211], [101.49000, 6.85300], [101.49300, 6.85400]];
    const encode = (coords: [number, number][]) => {
      const prev = [0, 0];
      return coords.map(([lon, lat]) => [lat, lon].map((value, j) => {
        const next = Math.round(value * 1e5), delta = next - prev[j]; prev[j] = next;
        let bits = delta < 0 ? ~(delta << 1) : delta << 1;
        let out = "";
        while (bits >= 32) { out += String.fromCharCode((32 | (bits & 31)) + 63); bits >>= 5; }
        return out + String.fromCharCode(bits + 63);
      }).join("")).join("");
    };
    const edgeCalls: { action: string; args: unknown[] }[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const networkResponse = baseHighwayNetworkResponse(url);
      if (networkResponse) return networkResponse;
      if (url.includes("/functions/v1/hdms-api")) {
        const body = JSON.parse(String(init?.body || "{}"));
        edgeCalls.push({ action: body.action, args: body.args });
        if (body.action === "reverseGeocodeGoogleAction") {
          return new Response(
            JSON.stringify({
              configured: true,
              available: true,
              found: true,
              road: "ถนนหนองจิก",
              village: "บ้านดี",
              subdistrict: "รูสะมิแล",
              district: "เมืองปัตตานี",
              province: "ปัตตานี",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (body.action === "computeGoogleDetourRouteAction") {
          return new Response(
            JSON.stringify({
              configured: true,
              available: true,
              found: true,
              distanceMeters: single ? 13_100 : 4200,
              durationSeconds: single ? 0 : 360,
              encodedPolyline: encode(drawn),
              steps: single ? [
                { maneuver: "DEPART", instructions: "ตรงไปตาม ปน.2016", distanceMeters: 13_100, durationSeconds: 0, startLocation: drawn[0] },
              ] : [
                { maneuver: "DEPART", instructions: "มุ่งหน้าทางทิศเหนือไปตาม ทล.42", distanceMeters: 850, durationSeconds: 60, startLocation: drawn[0] },
                { maneuver: "TURN_LEFT", instructions: "เลี้ยวซ้ายเข้าสู่ ทางหลวงชนบท ปน.2010", distanceMeters: 3350, durationSeconds: 300, startLocation: drawn[1] },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
      }
      throw new Error(`Unexpected fetch in mocked Tier 1 test: ${url}`);
    }) as typeof fetch;

    try {
      const advice = await generateAutoDetourAdvice(
        drawn[0],
        drawn[2],
        drawn,
        "42",
        [],
        undefined,
        "FORWARD_ONLY",
        { forwardWaypoints: [drawn[1]] }
      );

      expect(advice).toContain("ต.ปะนาเระ อ.ปะนาเระ");
      expect(edgeCalls.some(call => call.action === "reverseGeocodeGoogleAction")).toBe(false);
      expect(advice).toContain("เลี้ยวซ้าย: เข้าสู่ ทางหลวงชนบท ปน.2010 (ระยะทาง 3.35 กม.)");
      expect(advice).toContain("รวมระยะทางเลี่ยง: 4.20 กม.");
      expect(advice).toContain("ประมาณ 6 นาที");

      const routeCall = edgeCalls.find((c) => c.action === "computeGoogleDetourRouteAction");
      expect(routeCall).toBeDefined();
      expect((routeCall?.args[0] as any)?.intermediates).toEqual([drawn[1]]);
      single = true;
      const oneStep = await generateAutoDetourAdvice(drawn[0], drawn[2], drawn, "42", [], undefined, "FORWARD_ONLY");
      expect(oneStep).toContain("2. ตรงไป: ตาม ปน.2016 (ระยะทาง 13.10 กม.)");
      expect(oneStep).toContain("รวมระยะทางเลี่ยง: 13.10 กม.");
      expect(oneStep).not.toContain("ใช้เวลาเดินทางประมาณ");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("Falls back gracefully with circuit breaker to hardened OSRM (end of road, off ramp, ปน. refs) when Google key is unset", async () => {
    const originalFetch = globalThis.fetch;
    let googleRouteCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const networkResponse = baseHighwayNetworkResponse(url);
      if (networkResponse) return networkResponse;
      if (url.includes("/functions/v1/hdms-api")) {
        const body = JSON.parse(String(init?.body || "{}"));
        if (body.action === "computeGoogleDetourRouteAction") googleRouteCalls++;
        return new Response(
          JSON.stringify({ configured: false, available: false }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("nominatim.openstreetmap.org")) {
        return new Response(
          JSON.stringify({
            address: { road: "ถนนหนองจิก", suburb: "รูสะมิแล", county: "เมืองปัตตานี", state: "ปัตตานี" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/route/v1/driving/")) {
        return new Response(
          JSON.stringify({
            code: "Ok",
            routes: [
              {
                distance: 2500,
                duration: 210,
                geometry: { type: "LineString", coordinates: [[101.25, 6.85], [101.28, 6.88]] },
                legs: [
                  {
                    steps: [
                      { maneuver: { type: "depart", location: [101.25, 6.85] }, distance: 400, name: "ทล.42", ref: "42" },
                      { maneuver: { type: "end of road", modifier: "left", location: [101.254, 6.854] }, distance: 18, name: "ถนนโยธาธิการ", ref: "ปน.2003" },
                      { maneuver: { type: "depart", location: [101.256, 6.856] }, distance: 1200, name: "ถนนโยธาธิการ", ref: "ปน.2003" },
                      { maneuver: { type: "off ramp", modifier: "right", location: [101.26, 6.86] }, distance: 25, name: "ทางเบี่ยง 418", ref: "" },
                      { maneuver: { type: "off ramp", location: [101.265, 6.865] }, distance: 35, name: "ทางเชื่อมทดสอบ", ref: "" },
                      { maneuver: { type: "roundabout", location: [101.27, 6.87] }, distance: 60, name: "ถนนพ้นวงเวียน", ref: "" },
                      { maneuver: { type: "arrive", location: [101.28, 6.88] }, distance: 0, name: "ทล.418", ref: "418" },
                    ],
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    try {
      const advice = await generateAutoDetourAdvice(
        [101.25, 6.85],
        [101.28, 6.88],
        [[101.25, 6.85], [101.28, 6.88]],
        "42",
        [],
        undefined,
        "TWO_WAY"
      );

      // Should call Google route proxy at most once per direction (and trip circuit breaker after configured:false)
      expect(googleRouteCalls).toBe(1);
      expect(advice).toContain("เลี้ยวซ้าย: ที่ปลายถนน เข้าสู่ ถนนโยธาธิการ ปน.2003 (ระยะทาง 18.00 ม.)");
      expect(advice).toContain("ตรงไป: ตาม ถนนโยธาธิการ ปน.2003 (ระยะทาง 1.20 กม.)");
      expect(advice).toContain("ใช้ทางออกขวา: เข้าสู่ ทางเบี่ยง 418 (ระยะทาง 25.00 ม.)");
      expect(advice).toContain("ใช้ทางออก: ตามป้ายไปยัง ทางเชื่อมทดสอบ");
      expect(advice).toContain("เข้าสู่วงเวียน: ตามป้ายมุ่งหน้าสู่ ถนนพ้นวงเวียน");
      expect(advice).not.toContain("เข้าสู่วงเวียน (เลี้ยวซ้าย)");
      expect(advice).not.toContain("ทล.2003");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("resolveArea enforces 35m nearby reuse threshold and parses Google components", async () => {
    const originalFetch = globalThis.fetch;
    let googleGeoCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const networkResponse = baseHighwayNetworkResponse(url);
      if (networkResponse) return networkResponse;
      if (url.includes("/functions/v1/hdms-api")) {
        const body = JSON.parse(String(init?.body || "{}"));
        if (body.action === "reverseGeocodeGoogleAction") {
          googleGeoCalls++;
          const [lon] = body.args as [number, number];
          return new Response(
            JSON.stringify({
              configured: true,
              available: true,
              found: true,
              road: lon > 101.2505 ? "ถนนแยกใหม่" : "ถนนเดิม",
              village: "",
              subdistrict: lon > 101.2505 ? "บานา" : "รูสะมิแล",
              district: "เมืองปัตตานี",
              province: "ปัตตานี",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    try {
      const first = await resolveArea(101.23, 6.87);
      expect(first.source).toBe("google");
      expect(first.tambon).toBe("รูสะมิแล");
      expect(googleGeoCalls).toBe(1);

      // Move inside บานา (>35m and across zone) -> must NOT reuse previous cache
      const second = await resolveArea(101.275, 6.865);
      expect(second.tambon).toBe("บานา");
      expect(googleGeoCalls).toBe(2);

      const samePoint = await resolveArea(101.275, 6.865);
      expect(samePoint.tambon).toBe("บานา");
      expect(googleGeoCalls).toBe(2);

      // 13m east of second inside บานา -> reuses nearby within 35m when needRoad is false
      const nearSecond = await resolveArea(101.27512, 6.865);
      expect(nearSecond.tambon).toBe("บานา");
      expect(googleGeoCalls).toBe(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("Edge proxy keeps Google Maps API key server-only and ignores malformed/SSRF inputs in source contract", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const root = process.cwd();
    const edgeSrc = fs.readFileSync(path.join(root, "supabase/functions/hdms-api/index.ts"), "utf8");
    const publicConfig = fs.readFileSync(path.join(root, ".github/hdms-public.json"), "utf8");

    expect(publicConfig).not.toContain("GOOGLE_MAPS_API_KEY");
    expect(publicConfig).not.toContain("LONGDO_REST_API_KEY");
    expect(edgeSrc).toContain('Deno.env.get("GOOGLE_MAPS_API_KEY")');
    expect(edgeSrc).toContain('Deno.env.get("LONGDO_REST_API_KEY")');
    expect(edgeSrc).toContain('"X-Goog-Maps-Solution-ID": "gmp_git_agentskills_v1"');
    expect(edgeSrc).toContain("https://geocode.googleapis.com/v4/geocode/location");
    expect(edgeSrc).toContain("https://routes.googleapis.com/directions/v2:computeRoutes");
    expect(edgeSrc).toContain("https://api.longdo.com/map/services/address");
  });

  test("ignores non-tambon municipality labels (e.g. town: ปัตตานี) and maps real Pattani zones cleanly", async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      const networkResponse = baseHighwayNetworkResponse(url);
      if (networkResponse) return networkResponse;
      if (url.includes("/functions/v1/hdms-api")) {
        return new Response(JSON.stringify({ configured: false, available: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("nominatim.openstreetmap.org")) {
        if (url.includes("lon=101.235")) {
          return new Response(
            JSON.stringify({
              address: { road: "ถนนเจริญประดิษฐ์", town: "ปัตตานี", county: "อำเภอเมืองปัตตานี", province: "จังหวัดปัตตานี" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            address: { village: "บ้านกรือเซะ", county: "อำเภอเมืองปัตตานี", province: "จังหวัดปัตตานี" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    try {
      const psuArea = await resolveArea(101.235, 6.879, { needRoad: true });
      expect(psuArea.tambon).toBe("รูสะมิแล");
      expect(psuArea.tambon).not.toBe("ปัตตานี");
      expect(psuArea.amphoe).toBe("เมืองปัตตานี");
      expect(psuArea.road).toBe("ถนนเจริญประดิษฐ์");

      const krueSeArea = await resolveArea(101.303, 6.871);
      expect(krueSeArea.tambon).toBe("ตันหยงลุโละ");
      expect(krueSeArea.amphoe).toBe("เมืองปัตตานี");
      expect(krueSeArea.village).toBe("บ้านกรือเซะ");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("Edge proxy handles OSRM routing & Nominatim reverse geocode server-side without browser direct calls", async () => {
    resetOsrmClient();
    const originalFetch = globalThis.fetch;
    const edgeActionsCalled: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const networkResponse = baseHighwayNetworkResponse(url);
      if (networkResponse) return networkResponse;
      if (url.includes("/functions/v1/hdms-api")) {
        const body = JSON.parse(String(init?.body || "{}"));
        edgeActionsCalled.push(body.action);
        if (body.action === "reverseGeocodeGoogleAction") {
          return new Response(JSON.stringify({ configured: false, available: false }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (body.action === "reverseGeocodeLongdoAction") {
          return new Response(JSON.stringify({ configured: false, available: false }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (body.action === "proxyReverseGeocodeAction") {
          return new Response(
            JSON.stringify({
              available: true,
              found: true,
              address: {
                road: "ถนนหนองจิก",
                subdistrict: "ตำบลรูสะมิแล",
                district: "อำเภอเมืองปัตตานี",
                province: "จังหวัดปัตตานี",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (body.action === "proxyOsrmRouteAction") {
          return new Response(
            JSON.stringify({
              available: true,
              found: true,
              data: {
                code: "Ok",
                routes: [
                  {
                    distance: 1500,
                    duration: 120,
                    geometry: { type: "LineString", coordinates: [[101.24, 6.87], [101.26, 6.88]] },
                  },
                ],
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
      }
      throw new Error(`Browser should not call external upstream directly: ${url}`);
    }) as typeof fetch;

    try {
      const area = await resolveArea(101.24, 6.87, { needRoad: true });
      expect(area.tambon).toBe("รูสะมิแล");
      expect(area.road).toBe("ถนนหนองจิก");

      const osrmRes = await fetchOsrmWithFailover("101.24,6.87;101.26,6.88");
      expect(osrmRes?.source).toBe("edge");
      expect(osrmRes?.data?.routes?.[0]?.distance).toBe(1500);
      expect(edgeActionsCalled).toContain("proxyReverseGeocodeAction");
      expect(edgeActionsCalled).toContain("proxyOsrmRouteAction");

      const fs = await import("node:fs");
      const path = await import("node:path");
      const edgeSrc = fs.readFileSync(path.join(process.cwd(), "supabase/functions/hdms-api/index.ts"), "utf8");
      expect(edgeSrc).toContain('"proxyOsrmRouteAction"');
      expect(edgeSrc).toContain('"proxyReverseGeocodeAction"');
      expect(edgeSrc).toContain('"reverseGeocodeLongdoAction"');
      expect(edgeSrc).toContain("HDMS-Pattani-DOH/2.0");
      const clientSrc = fs.readFileSync(path.join(process.cwd(), "lib/hdms-api.ts"), "utf8");
      expect(clientSrc).not.toContain('case "deleteRouteAction"');
      expect(clientSrc).not.toContain('case "setIncidentStatusAction"');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("Edge proxy handles Longdo reverse geocode server-side and keeps fallback when unconfigured", async () => {
    const originalFetch = globalThis.fetch;
    const origLongdoKey = process.env.NEXT_PUBLIC_LONGDO_MAP_KEY;
    process.env.NEXT_PUBLIC_LONGDO_MAP_KEY = "browser_tile_key_only";
    const edgeActions: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const networkResponse = baseHighwayNetworkResponse(url);
      if (networkResponse) return networkResponse;
      if (url.includes("/functions/v1/hdms-api")) {
        const body = JSON.parse(String(init?.body || "{}"));
        edgeActions.push(body.action);
        if (body.action === "reverseGeocodeGoogleAction") {
          return new Response(JSON.stringify({ configured: false, available: false }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (body.action === "reverseGeocodeLongdoAction") {
          return new Response(
            JSON.stringify({
              configured: true,
              available: true,
              found: true,
              subdistrict: "ปะกาฮะรัง",
              district: "เมืองปัตตานี",
              province: "ปัตตานี",
              road: "ทล.42",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
      }
      throw new Error(`Browser should not call Longdo REST directly when Edge secret is active: ${url}`);
    }) as typeof fetch;

    try {
      const edgeArea = await resolveArea(101.241, 6.861, { needRoad: true });
      expect(edgeArea.source).toBe("longdo");
      expect(edgeArea.tambon).toBe("ปะกาฮะรัง");
      expect(edgeArea.amphoe).toBe("เมืองปัตตานี");
      expect(edgeArea.road).toBe("ทล.42");
      expect(edgeActions).toContain("reverseGeocodeLongdoAction");

      resetAreaLookup();
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const networkResponse = baseHighwayNetworkResponse(url);
        if (networkResponse) return networkResponse;
        if (url.includes("/functions/v1/hdms-api")) {
          const body = JSON.parse(String(init?.body || "{}"));
          if (body.action === "reverseGeocodeGoogleAction" || body.action === "reverseGeocodeLongdoAction") {
            return new Response(JSON.stringify({ configured: false, available: false }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
        }
        if (url.startsWith("https://api.longdo.com/map/services/address") && url.includes("key=browser_tile_key_only")) {
          return new Response(
            JSON.stringify({
              subdistrict: "ตำบลตุยง",
              district: "อำเภอหนองจิก",
              province: "จังหวัดปัตตานี",
              road: "ทล.43",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`Unexpected fallback fetch URL: ${url}`);
      }) as typeof fetch;

      const fallbackArea = await resolveArea(101.181, 6.821, { needRoad: true });
      expect(fallbackArea.source).toBe("longdo");
      expect(fallbackArea.tambon).toBe("ตุยง");
      expect(fallbackArea.amphoe).toBe("หนองจิก");
      expect(fallbackArea.road).toBe("ทล.43");
    } finally {
      globalThis.fetch = originalFetch;
      if (origLongdoKey === undefined) delete process.env.NEXT_PUBLIC_LONGDO_MAP_KEY;
      else process.env.NEXT_PUBLIC_LONGDO_MAP_KEY = origLongdoKey;
    }
  });
});
