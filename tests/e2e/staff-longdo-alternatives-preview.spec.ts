import { expect, test, type Page } from "@playwright/test";
// @ts-expect-error Playwright loads this unmounted server .mts directly; the app compiler does not emit it.
import { createLongdoStaffRouteContract } from "../../supabase/functions/_shared/longdo-staff-route-contract.mts";
import { startPrivateRoutingFixture } from "./helpers/private-longdo-routing-fixture.mjs";
import { selectValue } from "./helpers/select-value";

const snapshot = { updatedAt: "2026-11-25T00:00:00Z", floodRoutes: [], detourRoutes: [],
  highwayLayers: [], offices: [], mapStyles: null, timelineUpdates: [], mitigationProjects: [],
  systemSettings: { name: "หน่วยทดสอบ", org: "หน่วยทดสอบ", phone: "1586" } };

async function openFixture(page: Page, baseURL: string, isMobile: boolean, scenario: string, beforeNavigate?: (origin: string) => Promise<unknown>, seedSavedDraftGeometry = false) {
  const origin = new URL(baseURL!).origin;
  const hits: string[] = [];
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route("**/functions/v1/hdms-api", route => {
    const { action, args } = route.request().method() === "POST" ? route.request().postDataJSON() : {};
    if (action) hits.push(action);
    if (action === "computeGoogleDetourRouteAction") return route.fulfill({ json: { configured: false } });
    if (action === "snapRouteAction") {
      const [start, end] = args as [[number, number], [number, number]];
      return route.fulfill({ json: [start, [101.1892, 6.8365], end] });
    }
    if (action === "proxyOsrmRouteAction") {
      const coords = args[0].coords as [number, number][];
      return route.fulfill({ json: { available: true, found: true,
        data: { routes: [{ distance: 520, duration: 70, geometry: { type: "LineString",
          coordinates: [coords[0], [101.1892, 6.8365], coords[coords.length - 1]] } }] } } });
    }
    return route.fulfill({ json: snapshot });
  });
  await beforeNavigate?.(origin);
  await page.goto(new URL(`${process.env.BASE_PATH || ""}/admin/?longdoFixture=${scenario}`, baseURL).href);
  if (isMobile) await page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true }).tap();
  else await page.getByRole("complementary").getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ }).click();
  await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption(scenario === "transport" ? "DIVIDED" : "SHARED");

  const a = page.getByLabel("พิกัดจุด A", { exact: true });
  const b = page.getByLabel("พิกัดจุด B", { exact: true });
  await a.fill("6.8340, 101.1860"); await a.blur();
  await b.fill("6.8390, 101.1920"); await b.blur();
  if (scenario === "transport") {
    const start = page.getByLabel("พิกัดจุดเริ่มต้นขากลับ (B → A)", { exact: true });
    const end = page.getByLabel("พิกัดจุดสิ้นสุดขากลับ (B → A)", { exact: true });
    await start.fill("6.8400, 101.1930"); await start.blur();
    await end.fill("6.8350, 101.1870"); await end.blur();
  }
  const tools = page.getByRole("group", { name: "จัดการเส้นบนแผนที่", exact: true });
  const legacy = tools.getByRole("button", { name: "คำนวณตามถนน", exact: true });
  await expect(legacy).toBeVisible();
  if (!isFixture || seedSavedDraftGeometry) await legacy.click();
  const check = page.getByText("ตรวจเส้นทาง", { exact: true });
  await check.click();
  const panel = page.getByRole("region", { name: "เทียบแนวทางเลี่ยงสำหรับเจ้าหน้าที่" });
  const compute = panel.getByRole("button", { name: "คำนวณด้วย Longdo" });
  await expect(page.getByRole("textbox", { name: "คำแนะนำเส้นทางเลี่ยงสำหรับประชาชน" })).toHaveCount(1);
  return { a, b, check, panel, compute, hits };
}

const isFixture = process.env.NEXT_PUBLIC_HDMS_LONGDO_GEOMETRY_FIXTURE === "1";
test("the default detour guidance has no Longdo preview", async ({ page, baseURL, isMobile }) => {
  test.skip(isFixture);
  const { panel, hits } = await openFixture(page, baseURL!, isMobile, "ready");
  await expect(panel).toHaveCount(0);
  expect(hits).not.toContain("upsertDetourRouteAction");
});

test("selects an isolated Longdo fixture option without storing or replacing HDMS", async ({ page, baseURL, isMobile }) => {
  test.skip(!isFixture);
  const { a,b,check,panel,compute,hits } = await openFixture(page, baseURL!, isMobile, "ready");
  const initial = [await a.inputValue(), await b.inputValue()];
  await expect(panel).toContainText("แนวจำลองในเครื่อง");
  await expect(compute).toBeEnabled();
  expect(hits).not.toContain("snapRouteAction");
  expect(hits).not.toContain("proxyOsrmRouteAction");
  await compute.click();
  const alternative = panel.getByRole("button", { name: "ทางเลือก 2", exact: true });
  if (isMobile) await alternative.tap(); else { await alternative.focus(); await alternative.press("Enter"); }
  await expect(alternative).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("note")).toContainText("แนว HDMS ไม่เปลี่ยน");
  await panel.getByRole("button", { name: "B → A", exact: true }).click();
  await expect(alternative).toHaveCount(0);
  await expect(compute).toBeDisabled(); // No independent reverse or proven shared provenance reached this component.
  await check.click();
  await expect(panel).toHaveCount(0);
  await expect(a).toHaveValue(initial[0]);
  await expect(b).toHaveValue(initial[1]);
  expect(hits).not.toContain("upsertDetourRouteAction");
});

test("ignores a late Longdo fixture response after changing direction", async ({ page, baseURL, isMobile }) => {
  test.skip(!isFixture);
  const { panel,compute,hits } = await openFixture(page, baseURL!, isMobile, "slow");
  await page.clock.install();
  await compute.click();
  await expect(panel.getByRole("status")).toHaveText("กำลังคำนวณ…");
  await panel.getByRole("button", { name: "B → A", exact: true }).click();
  await page.clock.fastForward(2000);
  await expect(compute).toBeDisabled();
  await expect(panel.getByRole("group", { name: "ตัวเลือกแนวทางเลี่ยง Longdo" })).toHaveCount(0);
  expect(hits).not.toContain("upsertDetourRouteAction");
});

test("returns to unchanged HDMS after mock Longdo timeout", async ({ page, baseURL, isMobile }) => {
  test.skip(!isFixture);
  const { a,b,panel,compute,hits } = await openFixture(page, baseURL!, isMobile, "timeout");
  const initial = [await a.inputValue(), await b.inputValue()];
  await page.clock.install();
  await compute.click();
  await expect(compute).toBeDisabled();
  await page.clock.fastForward(12_500);
  await expect(panel.getByRole("status")).toHaveText("หมดเวลารอผล Longdo แนว HDMS ไม่เปลี่ยน");
  await expect(compute).toBeEnabled();
  await expect(a).toHaveValue(initial[0]);
  await expect(b).toHaveValue(initial[1]);
  expect(hits).not.toContain("upsertDetourRouteAction");
});


test("separately formats actual admin AB/BA endpoints and ignores late AB through the synthetic contract", async ({ page, baseURL, isMobile }) => {
  test.skip(!isFixture);
  const requests: Array<{ direction: string; from: number[]; to: number[] }> = [];
  let results = 0;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  try {
    const { a, b, panel, compute, hits } = await openFixture(page, baseURL!, isMobile, "transport", origin => page.route(
      url => url.origin === origin && url.pathname === `${process.env.BASE_PATH || ""}/admin/__fixture-longdo-route`,
      async route => {
        expect(["127.0.0.1", "localhost", "[::1]"]).toContain(new URL(origin).hostname);
        expect(route.request().method()).toBe("POST");
        expect(route.request().headers().authorization).toBeUndefined();
        const input = route.request().postDataJSON();
        const handle = createLongdoStaffRouteContract({
          enabled: "1", entitlementConfirmed: true, display: "authorized-longdo",
          verifyOwner: async () => ({ ok: true, ownerUid: "mock-owner" }),
          getServerCredential: () => "fixture-placeholder-not-provider-credential",
          fetchProvider: async providerUrl => {
            const url = new URL(String(providerUrl));
            expect(url.origin + url.pathname).toBe("https://api.longdo.com/RouteService/geojson/route");
            expect([url.searchParams.get("mode"), url.searchParams.get("type"), url.searchParams.get("locale")]).toEqual(["t", "1", "th"]);
            const from = ["flon", "flat"].map(p => Number(url.searchParams.get(p)));
            const to = ["tlon", "tlat"].map(p => Number(url.searchParams.get(p)));
            requests.push({ direction: input.direction, from, to });
            if (input.direction === "ab") await pending;
            return Response.json({ type: "FeatureCollection", features: [{
              type: "Feature", geometry: { type: "LineString", coordinates: [from, to] },
            }] });
          },
        });
        const response = await handle(new Request(route.request().url(), { method: "POST",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }));
        expect(response.status).toBe(200);
        results++;
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
          .catch(error => { if (input.direction !== "ab") throw error; }); // AB may already be physically cancelled.
      },
    ));
    const initials = [await a.inputValue(), await b.inputValue()];
    await expect(compute).toBeEnabled();
    await compute.click();
    await expect.poll(() => requests.length).toBe(1);
    await panel.getByRole("button", { name: "B → A", exact: true }).click();
    await expect(compute).toBeEnabled();
    await compute.click();
    const choice = panel.getByRole("button", { name: "ทางเลือก 1", exact: true });
    await choice.click();
    await expect(choice).toHaveAttribute("aria-pressed", "true");
    release();
    await expect.poll(() => results).toBe(2);
    await expect(choice).toHaveAttribute("aria-pressed", "true");
    expect(requests).toEqual([
      { direction: "ab", from: [101.186, 6.834], to: [101.192, 6.839] },
      { direction: "ba", from: [101.193, 6.84], to: [101.187, 6.835] },
    ]);
    await expect(a).toHaveValue(initials[0]);
    await expect(b).toHaveValue(initials[1]);
    expect(hits).not.toContain("upsertDetourRouteAction");
  } finally { release(); }
});


test("inspecting an alternative does not adopt geometry, overwrite guidance, or write data", async ({ page, baseURL, isMobile }) => {
  test.skip(!isFixture);
  const { a, b, panel, compute, hits } = await openFixture(page, baseURL!, isMobile, "ready", undefined, true);
  const guidance = page.getByRole("textbox", { name: "คำแนะนำเส้นทางเลี่ยงสำหรับประชาชน" });
  const geometryView = page.getByRole("link", { name: "เทียบ Google Maps ขาไป A → B", exact: true });
  await expect(geometryView).toHaveAttribute("href", /destination=/);
  const originalGeometryLink = await geometryView.getAttribute("href");
  const originalPins = [await a.inputValue(), await b.inputValue()];
  const officialText = "ตัวอย่างคำแนะนำเดิมของ HDMS ห้ามเปลี่ยน";
  await guidance.fill(officialText);
  await expect(guidance).toHaveValue(officialText);
  const priorCalls = [...hits];
  await compute.click();
  const choice = panel.getByRole("button", { name: "ทางเลือก 1", exact: true });
  await choice.click();
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("note")).toContainText("แนว HDMS ไม่เปลี่ยน");
  await expect(geometryView).toHaveAttribute("href", originalGeometryLink!);
  await expect(guidance).toHaveValue(officialText);
  await expect(a).toHaveValue(originalPins[0]);
  await expect(b).toHaveValue(originalPins[1]);
  expect(hits.slice(priorCalls.length).filter(action => /save|upsert|update|upload|publish|snap|compute|proxy/i.test(action))).toEqual([]);
});


test("private same-origin HTTP adapter gates the real admin form and previews selected owner alternatives", async ({ page, baseURL, isMobile }) => {
  test.skip(!isFixture);
  const stats = { verifications: 0, credentials: 0, calls: [], responses: [] };
  const routePath = `${process.env.BASE_PATH || ""}/admin/__fixture-longdo-route`;
  const host = await startPrivateRoutingFixture(baseURL!, routePath, stats);
  try {
    const { a, b, panel, compute, hits } = await openFixture(page, host.origin, isMobile, "transport");
    const guidance = page.getByRole("textbox", { name: "คำแนะนำเส้นทางเลี่ยงสำหรับประชาชน" });
    const originalGuidance = "แนวเดิมของ HDMS ไม่เปลี่ยนเมื่อเลือกทดลอง";
    await guidance.fill(originalGuidance);
    const originalPins = [await a.inputValue(), await b.inputValue()];
    const status = panel.getByRole("status");
    const cookie = async (value: string) => page.context().addCookies([{
      name: "fixtureOwner", value, url: host.origin, httpOnly: true, sameSite: "Strict",
    }]);
    const fail = async () => {
      await compute.click();
      await expect(status).toContainText("คำนวณ Longdo ไม่ได้");
      expect(stats.calls).toHaveLength(0);
      expect(stats.credentials).toBe(0);
    };

    await fail(); // anonymous
    await cookie("other-signed-user");
    await fail();
    await cookie("owner-valid");
    host.setEnabled(false);
    await fail(); // authenticated fixture, but host configuration off
    expect(stats.verifications).toBe(2);
    host.setEnabled(true);
    const wrongOrigin = await fetch(host.origin + routePath, { method: "POST", headers: {
      origin: "https://untrusted.example.test", cookie: "fixtureOwner=owner-valid", "content-type": "application/json",
    }, body: JSON.stringify({ a: [101.186, 6.834], b: [101.192, 6.839], direction: "ab" }) });
    expect(wrongOrigin.status).toBe(404);
    expect(wrongOrigin.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(stats.verifications).toBe(2);
    expect(stats.credentials).toBe(0);
    const invalidMedia = await fetch(host.origin + routePath, { method: "POST", headers: {
      origin: host.origin, cookie: "fixtureOwner=owner-valid", "content-type": "text/plain",
    }, body: "not JSON" });
    expect(invalidMedia.status).toBe(400);
    expect(stats.credentials).toBe(0);

    await compute.click();
    await expect(status).toHaveText("พบ 2 ทางเลือก");
    const second = panel.getByRole("button", { name: "ทางเลือก 2", exact: true });
    await second.click();
    await expect(second).toHaveAttribute("aria-pressed", "true");
    await panel.getByRole("button", { name: "B → A", exact: true }).click();
    await expect(second).toHaveCount(0);
    await compute.click();
    await expect(status).toHaveText("พบ 2 ทางเลือก");
    const first = panel.getByRole("button", { name: "ทางเลือก 1", exact: true });
    await first.click();
    await expect(first).toHaveAttribute("aria-pressed", "true");

    expect(stats.calls).toEqual([
      { from: [101.186, 6.834], to: [101.192, 6.839], endpoint: "https://api.longdo.com/RouteService/geojson/route", mode: "t", type: "1", locale: "th" },
      { from: [101.193, 6.84], to: [101.187, 6.835], endpoint: "https://api.longdo.com/RouteService/geojson/route", mode: "t", type: "1", locale: "th" },
    ]);
    expect(stats.responses.map(({status}) => status)).toEqual([401, 401, 404, 404, 400, 200, 200]);
    expect(stats.responses.every(({cache}) => cache === "private, no-store")).toBe(true);
    await expect(guidance).toHaveValue(originalGuidance);
    await expect(a).toHaveValue(originalPins[0]);
    await expect(b).toHaveValue(originalPins[1]);
    expect(hits.filter(action => /save|upsert|update|upload|publish|snap|compute|proxy/i.test(action))).toEqual([]);
  } finally { await host.close(); }
});
