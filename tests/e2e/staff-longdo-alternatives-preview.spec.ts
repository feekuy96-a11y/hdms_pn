import { expect, test, type Page } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

const snapshot = { updatedAt: "2026-11-25T00:00:00Z", floodRoutes: [], detourRoutes: [],
  highwayLayers: [], offices: [], mapStyles: null, timelineUpdates: [], mitigationProjects: [],
  systemSettings: { name: "หน่วยทดสอบ", org: "หน่วยทดสอบ", phone: "1586" } };

async function openFixture(page: Page, baseURL: string, isMobile: boolean, scenario: string) {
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
  await page.goto(`${process.env.BASE_PATH || ""}/admin/?longdoFixture=${scenario}`);
  if (isMobile) await page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true }).tap();
  else await page.getByRole("complementary").getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ }).click();
  await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("SHARED");

  const a = page.getByLabel("พิกัดจุด A", { exact: true });
  const b = page.getByLabel("พิกัดจุด B", { exact: true });
  await a.fill("6.8340, 101.1860"); await a.blur();
  await b.fill("6.8390, 101.1920"); await b.blur();
  const tools = page.getByRole("group", { name: "จัดการเส้นบนแผนที่", exact: true });
  const legacy = tools.getByRole("button", { name: "คำนวณตามถนน", exact: true });
  await expect(legacy).toBeVisible();
  if (!isFixture) await legacy.click();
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
