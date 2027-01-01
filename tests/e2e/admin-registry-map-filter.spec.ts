import { expect, test, type Page } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

const base = process.env.BASE_PATH || "";
const date = "2026-11-27T01:10:00.000Z";
const geometry = (lat: number) => ({
  lat_start: lat, lon_start: 101.23, lat_end: lat + 0.004, lon_end: 101.26,
  coordinates_json: [[101.23, lat], [101.245, lat + 0.002], [101.26, lat + 0.004]],
  updated_at: date,
});
const floods = [
  { id: "F-NORTH", route_no: "42", section_name: "ทดสอบฝั่งเหนือ", traffic_status: "CLOSED", lat: 6.84, is_active: true, water_level_cm: 50 },
  { id: "F-SOUTH", route_no: "43", section_name: "ทดสอบฝั่งใต้", traffic_status: "WARNING", lat: 6.81, is_active: true, water_level_cm: 20 },
  { id: "F-RESOLVED", route_no: "44", section_name: "ทดสอบคืนสภาพ", traffic_status: "NORMAL", lat: 6.88, is_active: false, water_level_cm: 0 },
].map(({ lat, ...row }) => ({ ...geometry(lat), ...row, km_start: "5+000", km_end: "6+000", direction_meta: {} }));
const detours = [
  { id: "D-2065", route_name: "ทางเลี่ยง ปน.2065 ทดสอบ", flood_id_ref: "F-NORTH", lat: 6.855, is_active: true },
  { id: "D-2016", route_name: "ทางเลี่ยง ปน.2016 ทดสอบ", flood_id_ref: "F-SOUTH", lat: 6.825, is_active: true },
  { id: "D-INACTIVE", route_name: "ทางเลี่ยงปิดชั่วคราว", flood_id_ref: "F-NORTH", lat: 6.87, is_active: false },
].map(({ lat, ...row }) => ({ ...geometry(lat), direction_mode: "FORWARD_ONLY", description: "", ...row }));
const testData = {
  updatedAt: date, floodRoutes: floods, detourRoutes: detours, offices: [], highwayLayers: [],
  timelineUpdates: [], mitigationProjects: [], floodEvents: [], eventDetourLinks: [], eventSegments: [],
  systemSettings: { name: "ระบบทดสอบ", org: "ปัตตานี", phone: "1586" },
};
async function open(page: Page, data: object = testData) {
  await page.route("**/functions/v1/hdms-api*", (route) => route.fulfill({ json: data }));
  await page.goto(base + "/admin/");
}
async function showPane(page: Page, isMobile: boolean, name: "ฟอร์มข้อมูล" | "แผนที่ GIS") {
  if (isMobile) await page.getByRole("group", { name: "สลับมุมมองฟอร์มและแผนที่บนมือถือ" }).getByRole("button", { name }).click();
}
async function expectRoutes(page: Page, isMobile: boolean, floodIds: string[], detourIds: string[]) {
  await showPane(page, isMobile, "แผนที่ GIS");
  const canvas = page.locator(".hdms-map-canvas");
  await expect(canvas).toBeVisible();
  await expect.poll(async () => {
    const data = JSON.parse(await canvas.getAttribute("data-public-layer-opacities", { timeout: 4000 }) || "{}");
    return [Object.keys(data.floods ?? {}).sort(), Object.keys(data.detours ?? {}).sort()];
  }).toEqual([[...floodIds].sort(), [...detourIds].sort()]);
  await showPane(page, isMobile, "ฟอร์มข้อมูล");
}

test("admin detour search and dropdowns show only matched detours and their directly linked floods", async ({ page, isMobile }) => {
  await open(page);
  await page.getByRole("button", { name: "รายงานทางเลี่ยง", exact: true }).click();
  const search = page.getByRole("textbox", { name: "ค้นหาเส้นทางเลี่ยง" });
  const flood = selectValue(page, { name: "กรองตามจุดน้ำท่วม", exact: true });
  const status = selectValue(page, { name: "กรองตามสถานะทางเลี่ยง", exact: true });
  const filters = page.getByRole("group", { name: "ตัวกรองเส้นทางเลี่ยง" });
  const clear = filters.getByRole("button", { name: "ล้างทั้งหมด", exact: true });
  const results = filters.getByRole("status");
  await expect(results).toHaveText("พบ 3 เส้นทาง");
  await expect(clear).toBeDisabled();
  const allFloods = ["F-NORTH", "F-SOUTH"];
  await expectRoutes(page, isMobile, allFloods, ["D-2065", "D-2016"]);
  await search.fill("2065");
  await expect(results).toHaveText("พบ 1 จากทั้งหมด 3 เส้นทาง");
  await expect(clear).toBeEnabled();
  await expect(page.getByText(detours[0].route_name, { exact: true }).last()).toBeVisible();
  await expectRoutes(page, isMobile, ["F-NORTH"], ["D-2065"]);
  await flood.selectOption("F-SOUTH");
  await expect(results).toHaveText("พบ 0 จากทั้งหมด 3 เส้นทาง");
  await expectRoutes(page, isMobile, [], []);
  await search.clear();
  await expectRoutes(page, isMobile, ["F-SOUTH"], ["D-2016"]);
  await status.selectOption("INACTIVE");
  await expectRoutes(page, isMobile, [], []);
  await clear.click();
  await expect(results).toHaveText("พบ 3 เส้นทาง");
  await expect(clear).toBeDisabled();
  await expect(search).toBeFocused();
  await expectRoutes(page, isMobile, allFloods, ["D-2065", "D-2016"]);
  await search.fill("2065");
  await page.getByRole("button", { name: "รายงานภัยพิบัติ", exact: true }).click();
  await expectRoutes(page, isMobile, allFloods, ["D-2065", "D-2016"]);
});

test("detour dropdowns fit the frame and flood labels omit parenthetical text", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  await open(page, {
    ...testData,
    floodRoutes: [
      { ...floods[0], section_name: "ดอนยาง - บ้านดี (จุดที่ 2) สายทางตัวอย่างที่มีชื่อยาว" },
      ...floods.slice(1),
    ],
  });
  await page.getByRole("button", { name: "รายงานทางเลี่ยง", exact: true }).click();
  const flood = page.getByRole("combobox", { name: "กรองตามจุดน้ำท่วม", exact: true });
  const frame = page.locator("[data-picker-frame]").filter({ has: flood });
  await expect(frame.getByRole("combobox").nth(0)).toHaveAccessibleName("กรองตามจุดน้ำท่วม");
  await expect(frame.getByRole("combobox").nth(1)).toHaveAccessibleName("กรองตามสถานะทางเลี่ยง");

  for (const name of ["กรองตามจุดน้ำท่วม", "กรองตามสถานะทางเลี่ยง", "ขอบเขตส่งออกทางเลี่ยง", "รูปแบบส่งออกทางเลี่ยง"]) {
    const field = frame.getByRole("combobox", { name, exact: true });
    await field.click();
    const menu = frame.getByRole("listbox", { name: `ตัวเลือก: ${name}`, exact: true });
    await expect(menu).toBeVisible();
    const [panel, bounds, input] = await Promise.all([menu.boundingBox(), frame.boundingBox(), field.boundingBox()]);
    expect(panel).not.toBeNull();
    expect(bounds).not.toBeNull();
    expect(panel!.x).toBeGreaterThanOrEqual(Math.max(0, bounds!.x) - 1);
    expect(panel!.x + panel!.width).toBeLessThanOrEqual(Math.min(page.viewportSize()!.width, bounds!.x + bounds!.width) + 1);
    expect(await menu.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    if (name === "กรองตามจุดน้ำท่วม") {
      if (isMobile) expect(panel!.width).toBeGreaterThan(input!.width + 20);
      await expect(menu.getByRole("option", { name: "ทล.42 - ดอนยาง - บ้านดี สายทางตัวอย่างที่มีชื่อยาว ระหว่าง กม.5+000 ถึง กม.6+000", exact: true })).toBeVisible();
      await expect(menu.getByRole("option", { name: /กำลังเกิดเหตุ|ปกติแล้ว|จุดที่ 2/ })).toHaveCount(0);
      await field.fill("ทล.๔๒ กม.5+000");
      await expect(menu.getByRole("option")).toHaveCount(1);
      await field.press("Enter");
      await expect(flood).toHaveValue(/ดอนยาง/);
    } else {
      await field.press("Escape");
    }
  }
});

test("admin flood search and dropdowns show only matched floods and their directly linked detours", async ({ page, isMobile }) => {
  await open(page);
  await page.getByRole("button", { name: "รายงานภัยพิบัติ", exact: true }).click();
  const search = page.getByRole("textbox", { name: "ค้นหาเหตุการณ์น้ำท่วม" });
  const road = selectValue(page, { name: "กรองตามสายทางหลวง", exact: true });
  const filters = page.getByRole("group", { name: "ตัวกรองเหตุการณ์น้ำท่วม" });
  const clear = filters.getByRole("button", { name: "ล้างทั้งหมด", exact: true });
  const results = filters.getByRole("status");
  await expect(results).toHaveText("พบ 2 เหตุการณ์ (2 ช่วง)");
  await expect(clear).toBeEnabled();
  const detourIds = ["D-2065", "D-2016"];
  await expectRoutes(page, isMobile, ["F-NORTH", "F-SOUTH"], detourIds);
  await search.fill("ฝั่งเหนือ");
  await expect(results).toHaveText("พบ 1 เหตุการณ์ (1 ช่วง)");
  await expectRoutes(page, isMobile, ["F-NORTH"], ["D-2065"]);
  await road.selectOption("43");
  await expect(results).toHaveText("พบ 0 เหตุการณ์ (0 ช่วง)");
  await expectRoutes(page, isMobile, [], []);
  await search.clear();
  await expectRoutes(page, isMobile, ["F-SOUTH"], ["D-2016"]);
  await road.selectOption("44");
  await page.getByRole("button", { name: /^ปกติแล้ว/ }).click();
  await expectRoutes(page, isMobile, [], []);
  await clear.click();
  await expect(results).toHaveText("พบ 3 เหตุการณ์ (3 ช่วง)");
  await expect(clear).toBeDisabled();
  await expect(search).toBeFocused();
  await expectRoutes(page, isMobile, ["F-NORTH", "F-SOUTH"], detourIds);
});


test("admin narrows modern event links in one hop and ignores nearby or withdrawn routes", async ({ page, isMobile }) => {
  const east = { ...floods[0], ...geometry(6.90), id: "F-EAST", route_no: "45", section_name: "ขอบตะวันออก" };
  const alternative = { ...detours[0], ...geometry(6.86), id: "D-ALTERNATIVE", flood_id_ref: null, route_name: "ทางเลือกสำรอง 7654" };
  const withdrawn = { ...detours[0], id: "D-WITHDRAWN", route_name: "ทางเลี่ยงถอนแล้ว 8765" };
  const link = (eventId: string, detourId: string, position: number, recommendation = "PENDING") => ({
    eventId, detourId, position, eventDirection: "BOTH", detourDirection: "FORWARD", recommendation, reviewedGeometryVersion: null,
  });
  await open(page, {
    ...testData,
    floodRoutes: [...floods, east],
    detourRoutes: [...detours, alternative, withdrawn],
    eventSegments: [{ flood_id: "F-NORTH", event_id: "EV-NORTH" }, { flood_id: east.id, event_id: "EV-EAST" }],
    eventDetourLinks: [
      link("EV-NORTH", "D-2065", 1),
      link("EV-NORTH", alternative.id, 2),
      link("EV-NORTH", withdrawn.id, 3, "WITHDRAWN"),
      link("EV-EAST", "D-2065", 1),
    ],
  });
  await page.getByRole("button", { name: "รายงานภัยพิบัติ", exact: true }).click();
  await page.getByRole("textbox", { name: "ค้นหาเหตุการณ์น้ำท่วม" }).fill("ฝั่งเหนือ");
  await expectRoutes(page, isMobile, ["F-NORTH"], ["D-2065", alternative.id]);
  await page.getByRole("button", { name: "รายงานทางเลี่ยง", exact: true }).click();
  const search = page.getByRole("textbox", { name: "ค้นหาเส้นทางเลี่ยง" });
  await search.fill("2065");
  await expectRoutes(page, isMobile, ["F-NORTH", east.id], ["D-2065"]);
  await search.fill("8765");
  await expectRoutes(page, isMobile, [], [withdrawn.id]);
  await search.fill("ไม่พบรายการ");
  await expectRoutes(page, isMobile, [], []);
});

test("smart registry chips combine OR within category and AND across categories with map parity", async ({ page, isMobile }) => {
  await open(page, { ...testData, floodRoutes: floods.map((row, index) => ({
    ...row, district: index === 0 ? "หนองจิก" : "เมืองปัตตานี",
  })) });
  await page.getByRole("button", { name: "รายงานภัยพิบัติ", exact: true }).click();
  const filter = page.getByRole("group", { name: "ตัวกรองเหตุการณ์น้ำท่วม" });
  const search = filter.getByRole("textbox", { name: "ค้นหาเหตุการณ์น้ำท่วม" });
  const results = filter.getByRole("status");
  const select = async (term: string, label: string) => {
    await search.fill(term);
    await filter.getByRole("group", { name: "คำแนะนำตัวกรอง" }).getByRole("button", { name: label, exact: true }).click();
    await expect(search).toHaveValue("");
  };
  await select("๔๒", "ทางหลวง: ทล.42");
  await expect(results).toHaveText("พบ 1 เหตุการณ์ (1 ช่วง)");
  await expectRoutes(page, isMobile, ["F-NORTH"], ["D-2065"]);
  await select("43", "ทางหลวง: ทล.43");
  await expect(results).toHaveText("พบ 2 เหตุการณ์ (2 ช่วง)");
  await expectRoutes(page, isMobile, ["F-NORTH", "F-SOUTH"], ["D-2065", "D-2016"]);
  await select("หนองจิก", "อำเภอ: หนองจิก");
  await expect(results).toHaveText("พบ 1 เหตุการณ์ (1 ช่วง)");
  await expectRoutes(page, isMobile, ["F-NORTH"], ["D-2065"]);
  await filter.getByRole("button", { name: "ลบตัวกรอง ทางหลวง ทล.42", exact: true }).click();
  await expect(results).toHaveText("พบ 0 เหตุการณ์ (0 ช่วง)");
  await expectRoutes(page, isMobile, [], []);
  await filter.getByRole("button", { name: "ลบตัวกรอง อำเภอ หนองจิก", exact: true }).click();
  await expect(results).toHaveText("พบ 1 เหตุการณ์ (1 ช่วง)");
  await expectRoutes(page, isMobile, ["F-SOUTH"], ["D-2016"]);
  await filter.getByRole("button", { name: "ล้างทั้งหมด", exact: true }).click();
  await expect(filter.getByRole("group", { name: "ตัวกรองที่เลือก" })).toHaveCount(0);
  await expect(results).toHaveText("พบ 3 เหตุการณ์ (3 ช่วง)");
});

test("smart detour chips select explicit local route codes without conflating highways", async ({ page, isMobile }) => {
  await open(page);
  await page.getByRole("button", { name: "รายงานทางเลี่ยง", exact: true }).click();
  const filter = page.getByRole("group", { name: "ตัวกรองเส้นทางเลี่ยง" });
  await filter.getByRole("textbox", { name: "ค้นหาเส้นทางเลี่ยง" }).fill("ปน.2065");
  await filter.getByRole("group", { name: "คำแนะนำตัวกรอง" }).getByRole("button", { name: "ทางหลวง: ปน.2065", exact: true }).click();
  await expect(filter.getByRole("status")).toHaveText("พบ 1 จากทั้งหมด 3 เส้นทาง");
  await expectRoutes(page, isMobile, ["F-NORTH"], ["D-2065"]);
});

test("CityPulse desktop navigation contrast and registry rows remain readable during 50:50 editing", async ({ page, isMobile }, testInfo) => {
  test.skip(isMobile, "Separate mobile workspace does not use the desktop green sidebar.");
  await page.setViewportSize({ width: 1363, height: 936 });
  await open(page);
  const nav = page.getByRole("navigation", { name: "เมนูระบบจัดการ" });
  const sidebar = page.getByRole("complementary").filter({ has: nav });
  const current = nav.getByRole("button", { name: "รายงานภัยพิบัติ", exact: true });
  const inactive = nav.getByRole("button", { name: "รายงานทางเลี่ยง", exact: true });
  const chooser = page.getByRole("button", { name: "รูปแบบสีพื้นที่จัดการ" });
  for (const [mode, name] of [["light", "ธีมสว่าง"], ["dark", "ธีมมืด"]] as const) {
    await chooser.click();
    await page.getByRole("group", { name: "เลือกธีมพื้นที่จัดการ" }).getByRole("button", { name, exact: true }).click();
    await expect(page.locator("[data-admin-theme]")).toHaveAttribute("data-admin-theme", mode);
    await expect(current).toHaveAttribute("aria-current", "page");
    const ratio = await sidebar.evaluate(el => {
      const rgb = (value: string) => (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
      const luminance = (color: number[]) => color.map(v => v / 255)
        .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const contrast = (a: number[], b: number[]) => {
        const x = luminance(a), y = luminance(b);
        return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
      };
      const gradient = getComputedStyle(el).backgroundImage.match(/rgb\([^)]+\)/g);
      if (!gradient || gradient.length < 2) throw new Error("Missing actual sidebar gradient");
      const activeButton = el.querySelector("nav button[aria-current='page']")!;
      const onGradient = [...el.querySelectorAll("nav > div > p, nav button:not([aria-current='page']) p, nav button:not([aria-current='page']) svg"), el.querySelector("div:first-child p")!];
      const selected = [...activeButton.querySelectorAll("p,svg")];
      const badges = [...el.querySelectorAll("nav button span[aria-hidden='true']:not(.sr-only)")];
      if (!onGradient.length || !selected.length || !badges.length) throw new Error("Missing sidebar contrast subjects");
      return {
        normal: Math.min(...onGradient.flatMap(node => gradient.map(bg => contrast(rgb(getComputedStyle(node).color), rgb(bg))))),
        selected: Math.min(...selected.map(node => contrast(rgb(getComputedStyle(node).color), rgb(getComputedStyle(activeButton).backgroundColor)))),
        badges: Math.min(...badges.map(node => contrast(rgb(getComputedStyle(node).color), rgb(getComputedStyle(node).backgroundColor)))),
      };
    });
    expect(ratio.normal).toBeGreaterThanOrEqual(4.5);
    expect(ratio.selected).toBeGreaterThanOrEqual(4.5);
    expect(ratio.badges).toBeGreaterThanOrEqual(4.5);
    await expect(inactive).toBeVisible();
  }
  await chooser.click();
  await page.getByRole("group", { name: "เลือกธีมพื้นที่จัดการ" }).getByRole("button", { name: "ธีมสว่าง", exact: true }).click();
  const registry = page.getByRole("region", { name: "งานติดตามเหตุการณ์น้ำท่วม" });
  const firstRow = registry.getByRole("table", { name: "ตารางรายงานภัยพิบัติ" }).getByRole("row").nth(1);
  await expect(firstRow).toBeInViewport({ ratio: .5 });
  await expectRoutes(page, false, ["F-NORTH", "F-SOUTH"], ["D-2065", "D-2016"]);
  await page.screenshot({ path: testInfo.outputPath("citypulse-review-desktop-explore.png"), animations: "disabled" });
  await registry.getByRole("button", { name: "เพิ่มเหตุการณ์", exact: true }).click();
  const editor = page.getByRole("region", { name: "แบบฟอร์มจัดการข้อมูล" });
  await expect(editor.getByRole("heading", { name: "รายงานสถานการณ์น้ำท่วม" })).toBeVisible();
  await expect(firstRow).toBeInViewport({ ratio: .5 });
  const [formBox, mapBox] = await Promise.all([editor.boundingBox(), page.locator("#admin-gis-map-pane").boundingBox()]);
  expect(Math.abs(formBox!.width - mapBox!.width)).toBeLessThanOrEqual(2);
  await expect(editor.getByRole("button", { name: "บันทึกเหตุการณ์", exact: true })).toBeInViewport();
  await editor.getByRole("button", { name: "สายทางและหลักกิโลเมตร", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("citypulse-review-desktop-edit.png"), animations: "disabled" });
  await editor.getByRole("button", { name: "กลับไปที่รายการ", exact: true }).click();
  await registry.getByRole("button", { name: /กางดูช่วงย่อยทั้งหมด ทล\.42/ }).click();
  await registry.getByRole("button", { name: "รายละเอียด", exact: true }).click();
  await expect(page.getByRole("region", { name: "แผงรายละเอียด" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("citypulse-review-desktop-detail.png"), animations: "disabled" });
  await page.getByRole("button", { name: "ปิดรายละเอียด", exact: true }).click();
  await page.getByRole("button", { name: "ซ่อนแผนที่", exact: true }).click();
  await expect(page.locator("#admin-gis-map-pane")).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("citypulse-review-desktop-table.png"), animations: "disabled" });
});

test("CityPulse mobile review captures registry and shared map on synthetic data", async ({ page, isMobile }, testInfo) => {
  test.skip(!isMobile, "Mobile viewport evidence.");
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(page.getByRole("table", { name: "ตารางรายงานภัยพิบัติ" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /ทล\.42 ตอนทดสอบฝั่งเหนือ/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("citypulse-review-mobile-registry.png"), animations: "disabled" });
  const failures: string[] = [];
  page.on("pageerror", error => failures.push(error.message));
  const registry = page.getByRole("region", { name: "งานติดตามเหตุการณ์น้ำท่วม" });
  const persistentMap = (await page.locator("[data-hdms-map]").elementHandle())!;
  await registry.getByRole("button", { name: /กางดูช่วงย่อยทั้งหมด ทล\.42/ }).click();
  const trigger = registry.getByRole("button", { name: "รายละเอียด", exact: true });
  await trigger.scrollIntoViewIfNeeded();
  const rowScroll = await page.evaluate(() => window.scrollY);
  await trigger.click();
  const detail = page.getByRole("region", { name: "รายละเอียดเหตุการณ์" });
  await expect(detail).toBeVisible();
  const close = detail.getByRole("button", { name: "ปิดรายละเอียด", exact: true });
  await expect(close).toBeInViewport();
  await expect.poll(async () => close.evaluate(el => {
    const sticky = document.querySelector('[aria-label="สลับมุมมองฟอร์มและแผนที่บนมือถือ"]');
    return el.getBoundingClientRect().top >= (sticky?.getBoundingClientRect().bottom ?? 0);
  })).toBe(true);
  await expect(page.locator("#admin-gis-map-pane")).toBeHidden();
  await expect(page.locator("[data-registry-selected=true]").filter({ visible: true })).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("citypulse-review-mobile-detail.png"), animations: "disabled" });
  await showPane(page, true, "แผนที่ GIS");
  const activeCanvas = page.locator(".hdms-map-canvas");
  await expect(activeCanvas).toBeVisible();
  await expect.poll(async () => JSON.parse(await activeCanvas.getAttribute("data-public-layer-opacities") || "{}").zoom).toBe(13);
  await showPane(page, true, "ฟอร์มข้อมูล");
  await close.click();
  await expect(trigger).toBeFocused();
  await expect.poll(() => page.evaluate(previous => Math.abs(window.scrollY - previous), rowScroll)).toBeLessThanOrEqual(8);
  await showPane(page, true, "แผนที่ GIS");
  expect(await page.locator("[data-hdms-map]").evaluate((element, original) => element === original && original.isConnected, persistentMap)).toBe(true);
  expect(failures.filter(message => /Invalid LatLng/.test(message))).toEqual([]);
  const canvas = page.locator(".hdms-map-canvas");
  await expect(canvas).toBeVisible();
  await expect.poll(async () => Object.keys(JSON.parse(await canvas.getAttribute("data-public-layer-opacities") || "{}").floods ?? {}).sort()).toEqual(["F-NORTH", "F-SOUTH"]);
  await page.screenshot({ path: testInfo.outputPath("citypulse-review-mobile-map.png"), animations: "disabled" });
  const north = page.locator("[data-hdms-map]").getByRole("button", { name: /^ทล\.42 \(1 ช่วง\)/ });
  await expect(north).toBeVisible();
  const before = (await north.boundingBox())!;
  await showPane(page, true, "ฟอร์มข้อมูล");
  await page.getByRole("button", { name: "รายงานทางเลี่ยง", exact: true }).click();
  const detours = page.getByRole("region", { name: "งานจัดการเส้นทางเลี่ยง" });
  await detours.getByRole("button", { name: "รายละเอียด", exact: true }).first().click();
  const detourDetail = page.getByRole("region", { name: "รายละเอียดเส้นทางเลี่ยง" });
  await expect(detourDetail).toBeVisible();
  await expect(detourDetail.getByRole("button", { name: "ปิดรายละเอียด", exact: true })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("citypulse-review-mobile-detour.png"), animations: "disabled" });
  // Closing a hidden-map detail cancels its pending center request.
  await detourDetail.getByRole("button", { name: "ปิดรายละเอียด", exact: true }).click();
  await showPane(page, true, "แผนที่ GIS");
  await expect.poll(async () => {
    const after = await north.boundingBox();
    return after ? Math.hypot(after.x - before.x, after.y - before.y) : Infinity;
  }).toBeLessThanOrEqual(4);
  expect(await page.locator("[data-hdms-map]").evaluate((element, original) => element === original && original.isConnected, persistentMap)).toBe(true);
  expect(failures.filter(message => /Invalid LatLng/.test(message))).toEqual([]);
});
