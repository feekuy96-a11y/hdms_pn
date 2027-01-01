import { openAdminEditor } from "./helpers/admin-editor";
import { expect, test } from "@playwright/test";

test("admin A/B area ignores a superseded pin and keeps an explicit area lookup", async ({ page, isMobile, baseURL }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const base = process.env.BASE_PATH || "";
  const origin = new URL(baseURL!).origin;
  let releaseOld!: () => void, releaseManual!: () => void;
  const oldGate = new Promise<void>(resolve => { releaseOld = resolve; });
  const manualGate = new Promise<void>(resolve => { releaseManual = resolve; });
  const names = ["ปลายขาไป", "ต้นเดิม", "ต้นล่าสุด", "ตอบหลังเลือกเอง"];
  const completed: number[] = [];
  const lookup: unknown[] = [];
  const writes: string[] = [];
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.hostname === "ms.longdo.com") return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' });
    if (url.hostname === "api.longdo.com" && url.pathname === "/map/services/address") {
      return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { country: "TH", subdistrict: "ต.เลือกเอง", district: "อ.เจ้าหน้าที่", province: "จ.ปัตตานี" } });
    }
    if (url.pathname === "/functions/v1/hdms-api") {
      const request = route.request().postDataJSON();
      const action = request?.action ?? "";
      if (action === "reverseGeocodeGoogleAction") {
        const index = lookup.push(request.args) - 1;
        if (index === 1) await oldGate;
        if (index === 3) await manualGate;
        await route.fulfill({ json: { configured: true, available: true, found: true, subdistrict: names[index], district: "สนามทดสอบ", province: "ปัตตานี" } });
        completed.push(index);
        return;
      }
      if (action === "snapRouteAction") return route.fulfill({ json: request.args });
      if (!/^get/.test(action)) writes.push(action);
      return route.fulfill({ json: { updatedAt: "2026-11-11T03:00:00.000Z", floodRoutes: [], detourRoutes: [], timelineUpdates: [], offices: [], highwayLayers: [], mitigationProjects: [] } });
    }
    if (url.pathname.includes("/route/v1/driving/")) {
      const coordinates = url.pathname.split("/").at(-1)!.split(";").map(p => p.split(",").map(Number));
      return route.fulfill({ json: { code: "Ok", routes: [{ distance: 1000, duration: 80, geometry: { type: "LineString", coordinates } }] } });
    }
    return url.origin === origin ? route.continue() : route.abort();
  });
  await page.goto(base + "/admin/");
  await openAdminEditor(page, "flood", isMobile);
  const form = page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true });
  const map = page.locator(".hdms-map-canvas").first();
  const section = page.locator("#flood-section-name-input");
  const place = async (endpoint: "A" | "B", x: number) => {
    if (isMobile && await form.isVisible()) await form.tap();
    await page.getByRole("button", { name: `เลือกจุด ${endpoint}`, exact: true }).click();
    await expect(map).toBeVisible();
    const bounds = (await map.boundingBox())!;
    const position = { x: bounds.width * x, y: bounds.height * .58 };
    if (isMobile) await map.tap({ position }); else await map.click({ position });
    if (isMobile) await form.tap();
  };
  const settle = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await place("B", .48);
  await expect.poll(() => completed).toContain(0);
  await place("A", .3);
  await expect.poll(() => lookup.length).toBe(2);
  await place("A", .58);
  await expect(section).toHaveValue(/ต้นล่าสุด.*ปลายขาไป/);
  releaseOld();
  await expect.poll(() => completed).toContain(1);
  await settle();
  await expect(section).toHaveValue(/ต้นล่าสุด.*ปลายขาไป/);

  if (process.env.NEXT_PUBLIC_HDMS_LONGDO_PLACES_KEY) {
    await place("A", .69);
    await expect.poll(() => lookup.length).toBe(4);
    await expect(section).toHaveValue("");
    const landmark = page.locator("#flood-village-landmark-input");
    await landmark.fill("จุดสังเกตจากเจ้าหน้าที่");
    await page.getByRole("button", { name: "ค้นหาตำบล อำเภอ และจังหวัดจากพิกัดจุดเริ่มต้น" }).click();
    await expect(section).toHaveValue(/เลือกเอง.*ปลายขาไป/);
    releaseManual();
    await expect.poll(() => completed).toContain(3);
    await settle();
    await expect(section).toHaveValue(/เลือกเอง.*ปลายขาไป/);
    await expect(landmark).toHaveValue("จุดสังเกตจากเจ้าหน้าที่");
  }
  expect(writes).toEqual([]);
});
