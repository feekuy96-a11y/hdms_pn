import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

const snapshot = { updatedAt: "2026-11-25T00:00:00Z", floodRoutes: [], detourRoutes: [],
  highwayLayers: [], offices: [], mapStyles: null, timelineUpdates: [], mitigationProjects: [],
  systemSettings: { name: "หน่วยทดสอบ", org: "หน่วยทดสอบ", phone: "1586" } };

test("staff Longdo fixture chooses an alternative without replacing the HDMS draft", async ({ page, baseURL, isMobile }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_LONGDO_GEOMETRY_FIXTURE !== "1");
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
  await page.goto(`${process.env.BASE_PATH || ""}/admin/`);
  if (isMobile) await page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true }).tap();
  else await page.getByRole("complementary").getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ }).click();
  await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("SHARED");
  const panel = page.getByRole("region", { name: "เทียบแนวทางเลี่ยงสำหรับเจ้าหน้าที่" });
  await expect(panel).toContainText("แนวจำลองในเครื่อง");
  const a = page.getByLabel("พิกัดจุด A", { exact: true });
  const b = page.getByLabel("พิกัดจุด B", { exact: true });
  await a.fill("6.8340, 101.1860"); await a.blur();
  await b.fill("6.8390, 101.1920"); await b.blur();
  const frame = page.getByRole("group", { name: "จัดการเส้นบนแผนที่", exact: true });
  await frame.getByRole("button", { name: "คำนวณตามถนน", exact: true }).click();
  const calculate = panel.getByRole("button", { name: "คำนวณแนวทางเลี่ยง" });
  await expect(calculate).toBeEnabled();
  const savedA = await a.inputValue(), savedB = await b.inputValue(), calls = hits.length;
  await calculate.click();
  const choice = panel.getByRole("button", { name: "ทางเลือก 2", exact: true });
  if (isMobile) await choice.tap();
  else { await choice.focus(); await choice.press("Enter"); }
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("note")).toContainText("แนว HDMS ไม่เปลี่ยน");
  await expect(a).toHaveValue(savedA);
  await expect(b).toHaveValue(savedB);
  expect(hits.slice(calls)).not.toContain("upsertDetourRouteAction");
  await panel.getByRole("button", { name: "B → A", exact: true }).click();
  await expect(choice).toHaveCount(0);
  await expect(calculate).toBeEnabled();
  await calculate.click();
  await expect(panel.getByRole("status")).toHaveText("พบ 3 แนวที่แสดงได้");
  if (isMobile) await choice.tap();
  else { await choice.focus(); await choice.press("Enter"); }
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  await expect(a).toHaveValue(savedA);
  await expect(b).toHaveValue(savedB);
  expect(hits.slice(calls)).not.toContain("upsertDetourRouteAction");
});

