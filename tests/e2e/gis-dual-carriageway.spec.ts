import { expect, test, type Page } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

const base = process.env.BASE_PATH || "";
const forward = [[101.20, 6.84], [101.26, 6.88], [101.32, 6.92]];
const reverse = [[101.32, 6.921], [101.26, 6.881], [101.20, 6.841]];
const target = {
  type: "Feature",
  properties: { feature_id: "fixture-main", section_group_id: "fixture-group", branch_type: "MAIN_CARRIAGEWAY", direction_code: "BOTH", route_no: "42", section_name: "ตอนทดสอบคันทางคู่", km_start: "0+000", km_end: "1+000", lanes: "4" },
  geometry: { type: "LineString", coordinates: [forward[0], forward[2]] },
};
// Canonical metadata already supplied by the highway registry before any edit.
const sentinel = {
  type: "Feature",
  properties: { feature_id: "fixture-unrelated", section_group_id: "fixture-unrelated-group", branch_type: "MAIN_CARRIAGEWAY", direction_code: "BOTH", branch_label: "คันทางเดี่ยว ๒ ทิศทาง (A ⇄ B)", route_no: "43", section_name: "สายทดสอบไม่เกี่ยวข้อง", km_start: "0+000", km_end: "1+000", lanes: "2", geometric_length_km: 15.669, remarks: "unchanged" },
  geometry: { type: "LineString", coordinates: [[101.4, 6.8], [101.5, 6.9]] },
};

test.use({ serviceWorkers: "block" });

async function setup(page: Page) {
  const layer = { layer_id: "MAIN_HIGHWAY", layer_name: "ทางหลวงสายหลัก", is_visible: true, metadata: {}, geojson_data: { type: "FeatureCollection", features: [structuredClone(target), structuredClone(sentinel)] } };
  const data = { updatedAt: "2026-11-13T00:00:00.000Z", floodRoutes: [], detourRoutes: [], timelineUpdates: [], mitigationProjects: [], offices: [], mapStyles: null, systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" }, highwayLayers: [layer] };
  const writes: typeof layer.geojson_data[] = [];
  let unresolved = false;
  let deferredForward: { started: () => void; release: Promise<void> } | undefined;
  // No request to real provider, tile server, database, or external service.
  await page.route("**/*", (route) => /^(localhost|127\.0\.0\.1)$/.test(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.route("**/functions/v1/hdms-api", async (route) => {
    const request = JSON.parse(route.request().postData() || "{}");
    let response: unknown = data;
    if (request.action === "updateHighwayLayerAction") {
      const next = structuredClone(request.args[0].geojsonData);
      writes.push(next);
      layer.geojson_data = next;
      response = { success: true, systemData: data };
    } else if (request.action === "proxyOsrmRouteAction") {
      const coords = request.args[0].coords as number[][];
      const backwards = coords[0][0] > coords[coords.length - 1][0];
      if (!backwards && deferredForward) {
        const pending = deferredForward;
        deferredForward = undefined;
        pending.started();
        await pending.release;
      }
      response = unresolved && backwards ? { available: true, found: false } : { available: true, found: true, data: { code: "Ok", routes: [{ geometry: { coordinates: backwards ? reverse : forward } }] } };
    } else if (!String(request.action).startsWith("get")) {
      await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Unexpected fixture request" }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(response) });
  });
  await page.route("https://router.project-osrm.org/**", async (route) => {
    const backwards = route.request().url().includes("101.32,6.92;101.2,6.84");
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(unresolved && backwards ? { code: "NoRoute", routes: [] } : { code: "Ok", routes: [{ geometry: { coordinates: backwards ? reverse : forward } }] }) });
  });
  async function openCurrentEditor() {
    await page.getByRole("row").filter({ hasText: "ตอนทดสอบคันทางคู่" }).first().getByRole("button", { name: "แนวถนน", exact: true }).click();
  }
  async function openEditor() {
    await page.goto(`${base}/admin/`);
    await page.getByRole("complementary").getByRole("button", { name: /โครงข่ายสายทาง/ }).click();
    await openCurrentEditor();
  }
  async function snapDual() {
    await selectValue(page, { name: "โครงสร้างทางหลวงตามจริง", exact: true }).selectOption("DUAL_CARRIAGEWAY");
    await page.getByRole("button", { name: "เกาะแนวถนน" }).click();
    await expect(page.getByText("แยก 2 คันทางจริง", { exact: false })).toBeVisible();
  }
  async function save() {
    await page.getByRole("button", { name: "บันทึกแนวถนน" }).click();
    await expect(page.getByText("บันทึกแนวถนนสำเร็จ", { exact: true })).toBeVisible();
  }
  function deferNextForward() {
    let release!: () => void;
    let started!: () => void;
    const arrived = new Promise<void>(resolve => { started = resolve; });
    deferredForward = { started, release: new Promise<void>(resolve => { release = resolve; }) };
    return { arrived, release };
  }
  return { writes, openEditor, openCurrentEditor, snapDual, save, deferNextForward, setUnresolved: () => { unresolved = true; } };
}

test("repeated dual-carriageway saves preserve one pair and unrelated data", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Dual-carriageway editor uses desktop workspace");
  const fixture = await setup(page);
  await fixture.openEditor();
  await fixture.snapDual();
  await fixture.save();
  expect(fixture.writes).toHaveLength(1);
  expect(fixture.writes[0].features).toHaveLength(3);
  expect(fixture.writes[0].features.find((feature) => feature.properties.feature_id === sentinel.properties.feature_id)).toEqual(sentinel);
  await fixture.openEditor();
  await expect(page.getByText("แยก 2 คันทางจริง", { exact: false })).toBeVisible();
  await fixture.snapDual();
  await fixture.save();
  expect(fixture.writes).toHaveLength(2);
  const first = fixture.writes[0].features.filter((feature) => feature.properties.route_no === "42");
  const second = fixture.writes[1].features.filter((feature) => feature.properties.route_no === "42");
  expect(second).toHaveLength(2);
  expect(new Set(second.map((feature) => feature.properties.feature_id)).size).toBe(2);
  expect(second.map((feature) => feature.properties.feature_id).sort()).toEqual(first.map((feature) => feature.properties.feature_id).sort());
  expect(second.map((feature) => feature.properties.direction_code).sort()).toEqual(["A_TO_B", "B_TO_A"]);
  expect(second.every((feature) => feature.properties.section_group_id === "fixture-group")).toBe(true);
  expect(second.find((feature) => feature.properties.direction_code === "A_TO_B")?.geometry.coordinates).toEqual(forward);
  expect(second.find((feature) => feature.properties.direction_code === "B_TO_A")?.geometry.coordinates).toEqual(reverse);
  expect(fixture.writes[1].features.find((feature) => feature.properties.feature_id === sentinel.properties.feature_id)).toEqual(sentinel);
});

test("unresolved reverse and cancelled drafts cannot modify saved highway data", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Dual-carriageway editor uses desktop workspace");
  const fixture = await setup(page);
  await fixture.openEditor();
  await fixture.snapDual();
  await page.getByRole("button", { name: "คืนค่าแนวเดิม" }).click();
  await expect(page.getByRole("button", { name: "บันทึกแนวถนน" })).toBeDisabled();
  await fixture.snapDual();
  await page.getByRole("button", { name: "วาด/แก้ไขอิสระ" }).click();
  await expect(page.getByRole("button", { name: "บันทึกแนวถนน" })).toBeDisabled();
  await page.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  expect(fixture.writes).toHaveLength(0);
  await fixture.openEditor();
  await fixture.snapDual();
  fixture.setUnresolved();
  const end = page.getByRole("textbox", { name: "พิกัด กม.สิ้นสุด" });
  await end.fill("6.93, 101.33");
  await end.press("Tab");
  await expect(page.getByRole("button", { name: "บันทึกแนวถนน" })).toBeDisabled();
  await page.getByRole("button", { name: "เกาะแนวถนน" }).click();
  await expect(page.getByRole("button", { name: "เกาะแนวถนน" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "บันทึกแนวถนน" })).toBeDisabled();
  expect(fixture.writes).toHaveLength(0);
  await selectValue(page, { name: "โครงสร้างทางหลวงตามจริง", exact: true }).selectOption("SINGLE_CENTERLINE");
  await fixture.save();
  expect(fixture.writes).toHaveLength(1);
  expect(fixture.writes[0].features).toHaveLength(2);
  expect(fixture.writes[0].features.find((feature) => feature.properties.feature_id === sentinel.properties.feature_id)).toEqual(sentinel);
});

test("cancel and reopen ignores delayed waypoint-removal geometry", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 800, "Dual-carriageway editor uses desktop workspace");
  const fixture = await setup(page);
  await fixture.openEditor();
  await page.getByRole("button", { name: "เพิ่มจุดดัดแนวจากแผนที่" }).click();
  const box = await page.locator(".leaflet-container").boundingBox();
  if (!box) throw new Error("Missing map for waypoint selection");
  await page.mouse.click(box.x + box.width * 0.78, box.y + box.height * 0.5);
  const remove = page.getByRole("button", { name: "ลบจุดดัดแนวถนนที่ 1" });
  await expect(remove).toBeVisible();
  const pending = fixture.deferNextForward();
  try {
    await remove.click();
    await pending.arrived;
    await page.getByRole("button", { name: "ยกเลิก", exact: true }).click();
    await fixture.openCurrentEditor();
    const original = page.getByText("เส้นปัจจุบัน 2 จุด · จุดดัด 0 จุด", { exact: true });
    await expect(original).toBeVisible();
    const settled = page.waitForResponse(response => response.url().endsWith("/functions/v1/hdms-api") && response.request().postData()?.includes("proxyOsrmRouteAction") === true);
    pending.release();
    await settled;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(original).toBeVisible();
    expect(fixture.writes).toHaveLength(0);
  } finally {
    pending.release();
  }
});
