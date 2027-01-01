import { openAdminEditor } from "./helpers/admin-editor";
import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

test("detour advice uses the actual A/B boundary and never generates an unverified itinerary", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const asked: string[] = [];
  const data = { updatedAt: "2026-11-27T00:00:00Z", floodRoutes: [], detourRoutes: [],
    timelineUpdates: [], mitigationProjects: [], offices: [], highwayLayers: [], mapStyles: null,
    systemSettings: { name: "ทดสอบ", org: "ทดสอบ", phone: "1586" } };
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith("/functions/v1/hdms-api")) {
      const { action } = request.method() === "POST" ? request.postDataJSON() || {} : {};
      asked.push(action);
      if (String(action).includes("Geocode")) return route.fulfill({ json: {
        available: true, configured: true, found: true, subdistrict: "พ่อมิ่ง", district: "ปะนาเระ",
      } });
      if (action === "computeGoogleDetourRouteAction") return route.fulfill({ json: { configured: false } });
      return route.fulfill({ json: data });
    }
    return url.origin === origin ? route.continue() : route.abort();
  });
  await page.goto((process.env.BASE_PATH || "") + "/admin/");
  await openAdminEditor(page, "detour");
  const fieldsInOrder = await page.locator("#detour-route-name-input, #detour-ref-flood-select, #detour-carriageway-structure")
    .evaluateAll((elements) => elements.map((element) => element.id));
  expect(fieldsInOrder).toEqual(["detour-route-name-input", "detour-ref-flood-select", "detour-carriageway-structure"]);
  const generate = page.getByRole("button", { name: "วิเคราะห์คำแนะนำ (ไป-กลับ)", exact: true });
  const advice = page.locator("#detour-advice-textarea");
  await generate.click();
  await expect(page.getByText("กรุณากำหนดพิกัดจุด A และ B ก่อนวิเคราะห์คำแนะนำ", { exact: true })).toBeVisible();
  await expect(advice).toHaveValue("");
  expect(asked).not.toContain("computeGoogleDetourRouteAction");

  for (const [label, value] of [["พิกัดจุด A", "6.852110, 101.489043"], ["พิกัดจุด B", "6.852099, 101.489054"]]) {
    const field = page.getByLabel(label, { exact: true });
    await field.fill(value);
    await field.blur();
  }
  await expect(page.getByRole("textbox", { name: /^ตำบลภาพ/ }).first()).toHaveValue("ปะนาเระ");
  await generate.click();
  await expect(advice).toHaveValue(/A → จุด B \(ต\.ปะนาเระ อ\.ปะนาเระ → ต\.ปะนาเระ อ\.ปะนาเระ\)/);
  const text = await advice.inputValue();
  expect(text).toContain("B → จุด A");
  expect(text).toContain("ยังไม่มีแนวเส้นที่ยืนยัน");
  expect(text).not.toMatch(/พ่อมิ่ง|ผิวทางลาดยาง|รถยนต์ทุกชนิด|สัญจรต่อได้ตามปกติ/);
});

for (const scenario of ["match", "mismatch", "no turns", "off-route point"] as const) {
  const detourLeavesDrawnRoute = scenario === "mismatch";
  test(`route steps must match the drawn detour (${scenario})`, async ({ page, baseURL, isMobile }) => {
    const origin = new URL(baseURL!).origin;
    const data = { updatedAt: "2026-11-27T00:00:00Z", floodRoutes: [], detourRoutes: [],
      timelineUpdates: [], mitigationProjects: [], offices: [], highwayLayers: [], mapStyles: null,
      systemSettings: { name: "ทดสอบ", org: "ทดสอบ", phone: "1586" } };
    await page.route("**/*", async (route) => {
      const req = route.request(), url = new URL(req.url());
      if (!url.pathname.endsWith("/functions/v1/hdms-api")) {
        return url.origin === origin ? route.continue() : route.abort();
      }
      const { action, args } = req.method() === "POST" ? req.postDataJSON() || {} : {};
      if (action === "proxyOsrmRouteAction") {
        const { coords, steps } = args[0];
        const [from, to] = [coords[0], coords.at(-1)] as [number, number][];
        const bend = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + (steps && detourLeavesDrawnRoute ? 0.003 : 0)];
        const geometry = { type: "LineString", coordinates: [from, bend, to] };
        const legs = [{ steps: [
          { distance: scenario === "no turns" ? 500 : 300, name: "ถนนทดสอบ", maneuver: { type: "depart", location: from }, geometry },
          ...(scenario === "no turns" ? [] : [{ distance: 200, name: "ถนนจุดเลี้ยวทดสอบ", maneuver: { type: "turn", modifier: from[0] < to[0] ? "right" : "left", location: scenario === "off-route point" ? [bend[0], bend[1] + 0.01] : bend }, geometry }]),
          { distance: 0, name: "", maneuver: { type: "arrive", location: to } },
        ] }];
        return route.fulfill({ json: { available: true, found: true, data: { routes: [{ distance: 500, duration: 60, geometry, legs }] } } });
      }
      if (action === "computeGoogleDetourRouteAction") return route.fulfill({ json: { configured: false } });
      return route.fulfill({ json: data });
    });
    await page.goto((process.env.BASE_PATH || "") + "/admin/");
    await openAdminEditor(page, "detour");
    for (const [label, value] of [["พิกัดจุด A", "6.852110, 101.489043"], ["พิกัดจุด B", "6.854000, 101.493000"]]) {
      const field = page.getByLabel(label, { exact: true });
      await field.fill(value);
      await field.blur();
    }
    await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("SHARED");
    await page.getByRole("button", { name: "คำนวณตามถนน", exact: true }).click();
    await expect(page.getByText(/คำนวณทางเลี่ยงตามถนนสำเร็จ/)).toBeVisible();
    if (scenario === "match") {
      const guidance = page.getByRole("region",{name:"คำแนะนำเส้นทางเลี่ยง",exact:true});
      await expect(guidance.getByRole("heading",{name:"คำแนะนำสำหรับประชาชน",exact:true})).toHaveCount(1);
      await expect(guidance.getByText("ใช้ข้อความตัวอย่างสไตล์มาตรฐาน",{exact:true})).toHaveCount(0);
      await expect(guidance.getByText("ตัวอย่างที่ประชาชนจะเห็น",{exact:true})).toHaveCount(0);
      await expect(guidance.getByRole("button",{name:"สลับมุมมองทิศทาง",exact:true})).toHaveCount(0);
      const compare=guidance.getByText("ตรวจเส้นทาง",{exact:true});
      const out=guidance.getByRole("link",{name:"เทียบ Google Maps ขาไป A → B",exact:true});
      const back=guidance.getByRole("link",{name:"เทียบ Google Maps ขากลับ B → A",exact:true});
      await expect(out).toBeHidden();
      await compare.click();
      await expect(out).toHaveAttribute("href",/origin=6\.852110%2C101\.489043/);
      await expect(back).toHaveAttribute("href",/origin=6\.854000%2C101\.493000/);
      await expect(guidance.getByText(/ใช้ลิงก์ Google Maps แบบเต็มที่มี api=1/)).toBeVisible();
    }
    await page.getByRole("button", { name: "วิเคราะห์คำแนะนำ (ไป-กลับ)", exact: true }).click();
    const advice = page.locator("#detour-advice-textarea");
    await expect(advice).toHaveValue(detourLeavesDrawnRoute ? /ยังยืนยันจุดเลี้ยว/ : /รวมระยะทางเลี่ยง: 0\.50 กม\./);
    const output = await advice.inputValue();
    expect(output).not.toContain("พื้นที่ตามแนวเส้นที่เลือก");
    expect(output).toMatch(/จุดเริ่มต้น: จุด A[\s\S]*จุดสิ้นสุด: จุด B[\s\S]*จุดเริ่มต้น: จุด B[\s\S]*จุดสิ้นสุด: จุด A/);
    if (detourLeavesDrawnRoute) {
      expect(output.match(/ขับไปตามทางเลี่ยง \(ระยะทาง [0-9]+\.[0-9]{2} ม\.\)/g)).toHaveLength(2);
      expect(output).not.toContain("เลี้ยวขวา");
    } else {
      expect(output).toContain(scenario === "no turns" ? "ระยะทาง 500.00 ม." : "ระยะทาง 300.00 ม.");
      if (scenario === "no turns") expect(output.match(/ระยะทาง 500\.00 ม\./g)).toHaveLength(2);
    }
    expect(await advice.inputValue()).not.toMatch(/รถยนต์ทุกชนิด|สัญจรต่อได้ตามปกติ/);
    const control = page.getByRole("button", { name: "ดูจุดเลี้ยวที่ 1 บนแผนที่", exact: true });
    const directions = page.getByRole("group", { name: "เลือกมุมมองทิศทางคำแนะนำ" });
    await directions.getByRole("button", { name: "ขาไป A → B", exact: true }).click();
    if (scenario === "match") {
      await expect(control).toBeVisible();
      await expect(page.locator(".hdms-draft-detour-turn")).toHaveCount(0);
      await control.click();
      const marker = page.locator(".hdms-draft-detour-turn[title='จุดเลี้ยวที่ 1']");
      await expect(marker).toBeVisible();
      if (isMobile) {
        await expect(page.getByRole("button", { name: "แผนที่ GIS", exact: true })).toHaveAttribute("aria-pressed", "true");
      }
      const numberDot = marker.locator(".hdms-draft-detour-turn-dot");
      const [targetBox, dotBox] = await Promise.all([marker.boundingBox(), numberDot.boundingBox()]);
      expect(targetBox?.width).toBe(44);
      expect(targetBox?.height).toBe(44);
      expect(dotBox?.width).toBe(18);
      expect(dotBox?.height).toBe(18);
      expect(Math.abs(dotBox!.x + dotBox!.width / 2 - targetBox!.x - targetBox!.width / 2)).toBeLessThan(1);
      expect(Math.abs(dotBox!.y + dotBox!.height / 2 - targetBox!.y - targetBox!.height / 2)).toBeLessThan(1);
      await expect(marker).toHaveAccessibleName("จุดเลี้ยวที่ 1");
      await marker.click();
      await expect(page.locator(".leaflet-popup-content").getByText("จุดเลี้ยวที่ 1", { exact: true })).toBeVisible();
      // A neutral map click dismisses; clicking the verified draft line at the
      // actual maneuver coordinate (formerly the numbered icon center) reveals it.
      await page.locator(".leaflet-popup-close-button").click();
      const map = page.locator(".leaflet-container").first();
      const point = await marker.boundingBox();
      const center = { x: point!.x + point!.width / 2, y: point!.y + point!.height / 2 };
      // In a resized workspace a fixed fractional point can hit the draft line.
      const dismiss = await map.evaluate((element, markerCenter) => {
        const b = element.getBoundingClientRect();
        const vectors = Array.from(element.querySelectorAll<HTMLCanvasElement>(".leaflet-overlay-pane canvas"));
        for (const fy of [.65, .4, .8, .25]) for (const fx of [.2, .35, .5, .7, .85]) {
          const x = b.left + b.width * fx, y = b.top + b.height * fy;
          const hit = document.elementFromPoint(x, y);
          if (!hit || !element.contains(hit) || hit.closest(".leaflet-marker-icon,.leaflet-popup,.leaflet-control,button,input,svg path") || Math.hypot(x - markerCenter.x, y - markerCenter.y) < 48) continue;
          const blank = vectors.every(canvas => {
            const rect = canvas.getBoundingClientRect(), context = canvas.getContext("2d");
            if (!context || !rect.width || !rect.height) return true;
            const scaleX = canvas.width / rect.width, scaleY = canvas.height / rect.height;
            const cx = (x - rect.left) * scaleX, cy = (y - rect.top) * scaleY;
            const x0 = Math.max(0, Math.floor(cx - 20 * scaleX)), y0 = Math.max(0, Math.floor(cy - 20 * scaleY));
            const x1 = Math.min(canvas.width, Math.ceil(cx + 20 * scaleX)), y1 = Math.min(canvas.height, Math.ceil(cy + 20 * scaleY));
            if (x1 <= x0 || y1 <= y0) return true;
            const pixels = context.getImageData(x0, y0, x1 - x0, y1 - y0).data;
            for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) return false;
            return true;
          });
          if (blank) return { x, y };
        }
        throw new Error("No verified blank map click target");
      }, center);
      if (isMobile) await page.touchscreen.tap(dismiss.x, dismiss.y);
      else await page.mouse.click(dismiss.x, dismiss.y);
      await expect(marker).toHaveCount(0);
      if (isMobile) await page.touchscreen.tap(center.x, center.y);
      else await page.mouse.click(center.x, center.y);
      await expect(marker).toBeVisible();
      if (isMobile) await page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true }).click();
      await directions.getByRole("button", { name: "ขากลับ B → A", exact: true }).click();
      await expect(control).toBeVisible();
      await expect(page.locator(".hdms-draft-detour-turn")).toHaveCount(0);
      await advice.fill("เจ้าหน้าที่กำลังแก้ข้อความ");
      await expect(control).toHaveCount(0);
      await expect(page.locator(".hdms-draft-detour-turn")).toHaveCount(0);
    } else {
      await expect(control).toHaveCount(0);
      await expect(page.locator(".hdms-draft-detour-turn")).toHaveCount(0);
    }
  });
}

test("editing a saved detour uses each stored pin, not route-wide area or a guessed province", async ({ page, baseURL, isMobile }) => {
  const origin = new URL(baseURL!).origin;
  const a = [101.489043, 6.852110], b = [101.660000, 6.940000];
  const data = { updatedAt: "2026-11-27T00:00:00Z", floodRoutes: [], detourRoutes: [{
    id: "DET-PIN-REVIEW", direction_mode: "FORWARD_ONLY", route_name: "ทางเลี่ยงทดสอบพิกัดเดิม", description: "", is_active: true,
    lat_start: a[1], lon_start: a[0], lat_end: b[1], lon_end: b[0], coordinates_json: [a, b],
    subdistrict: "พ่อมิ่ง", district: "ปะนาเระ",
    detour_meta: { start_point_photo: { lat: a[1], lon: a[0], caption: "ภาพต้นทาง" },
    end_point_photo: { lat: b[1], lon: b[0], caption: "ภาพปลายทาง" } },
  }], timelineUpdates: [], mitigationProjects: [], offices: [], highwayLayers: [], mapStyles: null,
  systemSettings: { name: "ทดสอบ", org: "ทดสอบ", phone: "1586" } };
  let longdoCalls = 0;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (url.hostname === "api.longdo.com" && url.pathname === "/RouteService/geojson/route") {
      longdoCalls++;
      expect(url.searchParams.get("flon")).toBe(String(a[0]));
      expect(url.searchParams.get("tlon")).toBe(String(b[0]));
      return route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json: [{
        type: "FeatureCollection", features: [{
          type: "Feature", properties: { turn: 5, name: "ถนนทดสอบ Longdo" },
          geometry: { type: "LineString", coordinates: [a, b] },
        }],
      }] });
    }
    if (url.hostname === "ms.longdo.com") return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="white"/></svg>',
    });
    if (url.pathname.endsWith("/functions/v1/hdms-api")) {
      const { action } = route.request().postDataJSON() || {};
      if (String(action).includes("Geocode")) return route.fulfill({ json: {
        available: true, configured: true, found: true, subdistrict: "พ่อมิ่ง", district: "ปะนาเระ",
      } });
      return route.fulfill({ json: data });
    }
    return route.abort();
  });
  await page.goto((process.env.BASE_PATH || "") + "/admin/");
  const list = page.getByRole("button", { name: "รายงานทางเลี่ยง", exact: true });
  if (isMobile && !await list.isVisible()) await page.getByRole("button", { name: "เมนู", exact: true }).click();
  await list.click();
  await page.getByRole("button", { name: "แก้ไข", exact: true }).first().click();
  if (process.env.NEXT_PUBLIC_HDMS_LONGDO_DETOUR_COMPARE_KEY === "mock-public-longdo") {
    const original = await page.locator("#edit-detour-advice-textarea").inputValue();
    await page.getByRole("button", { name: "ดูคำแนะนำจาก Longdo (A → B)", exact: true }).click();
    const guide = page.getByRole("region", { name: "คำแนะนำจาก Longdo บนแผนที่" });
    await expect(guide).toBeVisible();
    expect(longdoCalls).toBe(0);
    await guide.getByRole("button", { name: "เรียกคำแนะนำจาก Longdo", exact: true }).click();
    await expect(guide.getByRole("button", { name: /ตรงไป.*ถนนทดสอบ Longdo/ })).toBeVisible();
    expect(longdoCalls).toBe(1);
    await expect(page.locator("#edit-detour-advice-textarea")).toHaveValue(original);
  }
  await expect(page.getByLabel("ตำบลภาพจุดเริ่มต้น A")).toHaveValue("ปะนาเระ");
  await page.getByRole("tab", { name: /จุด B/ }).click();
  await expect(page.getByText(/ยังไม่พบข้อมูลพื้นที่/)).toBeVisible();
  await expect(page.getByLabel("จังหวัดภาพจุดสิ้นสุด B")).toHaveValue("");
  await page.getByRole("tab", { name: /จุด A/ }).click();
  await page.getByRole("button", { name: "ดึงจากจุด A", exact: true }).click();
  await expect(page.getByLabel("ตำบลภาพจุดเริ่มต้น A")).toHaveValue("ปะนาเระ");
  const lon = page.getByLabel("ลองจิจูดภาพจุดเริ่มต้น A"), lat = page.getByLabel("ละติจูดภาพจุดเริ่มต้น A");
  await lon.fill("101.419500");
  await lat.fill("6.718100");
  await lat.blur();
  await expect(page.getByLabel("ตำบลภาพจุดเริ่มต้น A")).toHaveValue("มายอ");
  await page.getByRole("button", { name: "วิเคราะห์คำแนะนำด้วยระบบเดิม", exact: true }).click();
  await expect(page.locator("#edit-detour-advice-textarea")).toHaveValue(/A → จุด B \(ต\.มายอ อ\.มายอ → ยังไม่ยืนยันพื้นที่\)/);
  await page.getByRole("button", { name: "เปิดเครื่องมือวาดแผนที่", exact: true }).click();
  if (process.env.NEXT_PUBLIC_HDMS_LONGDO_DETOUR_COMPARE_KEY === "mock-public-longdo") {
    const autoRoutes = page.getByRole("group", { name: "หาแนวเส้นทางอัตโนมัติ" });
    await expect(autoRoutes.getByRole("button", { name: "คำนวณตามถนน", exact: true })).toBeVisible();
    const longdo = autoRoutes.getByRole("button", { name: "แนะนำเส้นทางจาก Longdo", exact: true });
    await expect(longdo).toBeVisible();
    await longdo.click();
    await expect(autoRoutes.getByRole("button", { name: "เปรียบเทียบแนวเส้น", exact: true })).toBeVisible();
    expect(longdoCalls).toBe(1); // opening the toolbar does not send a second provider request
  }
  const mapEditTabs = page.getByRole("tablist", { name: "เลือกจุดต้นทางหรือปลายทางของทางเลี่ยง" });
  await expect(mapEditTabs).toBeVisible();
  await expect(page.getByRole("textbox", { name: /^ตำบลภาพ.*A/ })).toHaveValue("ปะนาเระ");
  await mapEditTabs.getByRole("tab", { name: /จุด B/ }).click();
  await expect(page.getByRole("textbox", { name: /^จังหวัดภาพ.*B/ })).toHaveValue("");
});
