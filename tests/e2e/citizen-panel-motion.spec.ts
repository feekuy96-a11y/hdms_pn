import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";
test.beforeEach(async ({ page }) => {
  await page.route(/\/functions\/v1\/hdms-api\/?$/, route => route.fulfill({ json: {
    floodRoutes: [], detourRoutes: [], highwayLayers: [], timelineUpdates: [], mitigationProjects: [], offices: [], mapStyles: null,
    systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวง", phone: "1586" },
  } }));
});

test("Layers opens and closes smoothly, remains inert during exit, and stays interruptible", async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(base + "/");
  const map = page.locator(".leaflet-container");
  await expect(map).toHaveCount(1);
  const mapNode = (await map.elementHandle())!;
  const layers = page.getByRole("button", { name: "เลเยอร์", exact: true });
  const panel = page.getByRole("region", { name: "เลเยอร์และสัญลักษณ์แผนที่" });
  const wrapper = page.locator("[data-hdms-layers-open]");
  await expect(wrapper).toHaveCSS("transition-duration", "0.15s, 0.15s, 0s");
  await layers.click();
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "รีเซ็ต", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(layers).toBeFocused();
  await expect(layers).toHaveAttribute("aria-expanded", "false");
  await expect(panel).toHaveCount(0);
  await expect(wrapper).toHaveAttribute("inert", "");
  await layers.press("Enter");
  await layers.press("Enter");
  await layers.press("Enter");
  await expect(panel).toHaveCount(1);
  await expect(wrapper).toHaveCSS("opacity", "1");
  expect(await map.evaluate((element, original) => element === original && original.isConnected, mapNode)).toBe(true);
});

test("reduced motion disables public panel transitions and dismissal restores its trigger", async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(base + "/");
  const layers = page.getByRole("button", { name: "เลเยอร์", exact: true });
  await layers.click();
  await expect(page.locator("[data-hdms-layers-open]")).toHaveCSS("transition-duration", "0s");
  await layers.click();
  const contact = isMobile ? page.getByRole("navigation", { name: "เมนูประชาชน" }).getByRole("button", { name: "ติดต่อ", exact: true }) : page.locator("[data-citizen-contact-desktop]");
  await contact.click();
  await expect(page.locator(".citizen-office-sheet")).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "ติดต่อหน่วยงาน" })).toHaveCount(0);
  await expect(contact).toBeFocused();
});

test("admin uses the right map controls and the text-free desktop sidebar toggle", async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto(base + "/admin/");
  if (isMobile) await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
  const map = page.locator("[data-hdms-map]");
  const tools = map.getByRole("group", { name: "เครื่องมือแผนที่" });
  const layers = tools.getByRole("button", { name: "เลเยอร์", exact: true });
  const panel = map.getByRole("region", { name: "เลเยอร์และสัญลักษณ์แผนที่" });
  const controlNames = ["Zoom in", "Zoom out", "ตำแหน่งของฉัน", "เลเยอร์"];
  const buttons = tools.getByRole("button");
  await expect(buttons).toHaveCount(4);
  for (const [index, name] of controlNames.entries()) {
    await expect(buttons.nth(index)).toHaveAccessibleName(name);
    await expect(buttons.nth(index)).toHaveText("");
  }
  await expect.poll(async () => {
    const [mapBounds, toolbar] = await Promise.all([map.boundingBox(), tools.boundingBox()]);
    return mapBounds!.x + mapBounds!.width - (toolbar!.x + toolbar!.width);
  }).toBeLessThanOrEqual(14);
  await layers.click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("checkbox", { name: /หมายเลขทางหลวง/ })).toBeChecked();
  await panel.getByText("ตั้งค่าเพิ่มเติม", { exact: true }).click();
  await expect(panel.getByRole("button", { name: "รวมเหตุการณ์", exact: true })).toHaveAttribute("aria-pressed", "true");
  const [mapBounds, toolbar, bounds] = await Promise.all([map.boundingBox(), tools.boundingBox(), panel.boundingBox()]);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(toolbar!.x);
  expect(bounds!.x).toBeGreaterThanOrEqual(mapBounds!.x);
  await panel.getByRole("button", { name: "รีเซ็ต", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(layers).toBeFocused();
  await expect(layers).toHaveAttribute("aria-expanded", "false");

  if (isMobile) {
    await page.getByRole("button", { name: "กลับไปส่วนกรอกฟอร์ม", exact: true }).click();
    await expect(tools).toBeHidden();
  } else {
    await page.getByRole("button", { name: "พับแผงควบคุม", exact: true }).click();
    const rail = page.getByRole("button", { name: /^(ขยาย|ย่อ)เมนู$/ });
    await expect(rail).toHaveText("");
    await rail.click();
    await expect(rail).toHaveText("");
    await expect(rail.locator("svg")).toHaveCount(1);
    await expect(page.getByText("ย่อแถบเมนูข้าง", { exact: true })).toHaveCount(0);
  }
});

test("the icon-only side panel toggle precedes the status row in both desktop maps", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop side panel; mobile retains its form and list navigation.");
  await page.setViewportSize({ width: 1440, height: 900 });
  const glyphs: Array<{ expanded: string | null; collapsed: string | null }> = [];
  for (const admin of [false, true]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(base + (admin ? "/admin/" : "/"));
    const map = page.locator("[data-hdms-map]");
    const toggle = map.locator("[data-hdms-map-pane-toggle]");
    const status = admin
      ? map.getByLabel("สรุปสถานการณ์และแถบควบคุมบนแผนที่")
      : map.getByRole("complementary", { name: "สรุปสถานการณ์บนแผนที่" });
    await expect(toggle).toHaveAccessibleName(admin ? "พับแผงควบคุม" : "ย่อรายการสายทาง");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(toggle).toHaveText("");
    await expect(status).toBeVisible();
    const [mapBox, buttonBox, statusBox] = await Promise.all([map.boundingBox(), toggle.boundingBox(), status.boundingBox()]);
    expect(buttonBox!.x - mapBox!.x).toBeLessThanOrEqual(14);
    expect(buttonBox!.x + buttonBox!.width).toBeLessThan(statusBox!.x);
    expect(Math.abs(buttonBox!.y - statusBox!.y)).toBeLessThanOrEqual(2);
    const expanded = await toggle.locator("svg").getAttribute("class");
    await toggle.press("Enter");
    await expect(toggle).toHaveAccessibleName(admin ? "เปิดแผงควบคุม" : "แสดงรายการสายทาง");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toHaveText("");
    await expect(toggle).toBeFocused();
    const collapsed = await toggle.locator("svg").getAttribute("class");
    expect(collapsed).not.toBe(expanded);
    glyphs.push({ expanded, collapsed });
    await page.setViewportSize({ width: 1023, height: 768 });
    await expect(toggle).toBeHidden();
    if (admin) await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
    await expect(map.getByRole("button", { name: "เลเยอร์", exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(toggle).toBeHidden();
    await expect(map.getByRole("button", { name: "เลเยอร์", exact: true })).toBeVisible();
  }
  expect(glyphs[0]).toEqual(glyphs[1]);
});

// Replaces the #439 horizontal pane regression with the same mobile/desktop
// preservation contract for the intentionally vertical CityPulse workspace.
test("admin adaptive workspace keeps one map and restores desktop data height", async ({ page, isMobile }) => {
  test.skip(isMobile, "Resize starts from the desktop separator.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(base + "/admin/");
  const pane = page.locator("#admin-map-workspace-pane");
  const sidebar = page.getByRole("complementary").filter({ has: page.getByRole("navigation", { name: "เมนูระบบจัดการ" }) });
  const mapPane = page.locator(".hdms-admin-map-pane");
  const map = page.locator("[data-hdms-map]");
  const separator = page.getByRole("separator", { name: "ลากเพื่อปรับความสูงแผงข้อมูลและแผนที่" });
  await expect(separator).toBeVisible();
  await expect(map).toHaveCount(1);
  const mapNode = (await map.elementHandle())!;
  const before = (await pane.boundingBox())!;
  const mapBefore = (await mapPane.boundingBox())!;
  const navBefore = (await sidebar.boundingBox())!;
  expect(Math.abs(before.x - mapBefore.x)).toBeLessThanOrEqual(1);
  expect(before.y).toBeGreaterThanOrEqual(mapBefore.y + mapBefore.height);
  expect(navBefore.x + navBefore.width).toBeLessThanOrEqual(mapBefore.x + 1);
  await separator.press("ArrowUp");
  await expect.poll(async () => (await pane.boundingBox())!.height).toBeGreaterThan(before.height + 10);
  const afterKeyboard = (await pane.boundingBox())!.height;
  const grip = (await separator.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 24, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => (await pane.boundingBox())!.height).toBeGreaterThan(afterKeyboard + 5);
  const resizedHeight = (await pane.boundingBox())!.height;
  const previousSearch = "0042";
  await page.getByRole("searchbox", { name: "ค้นหาสายทางบนแผนที่" }).fill(previousSearch);
  const hideMap = page.getByRole("button", { name: "ซ่อนแผนที่", exact: true });
  await hideMap.press("Enter");
  const showMap = page.getByRole("button", { name: "แสดงแผนที่", exact: true });
  await expect(showMap).toBeFocused();
  await expect(showMap).toHaveAttribute("aria-expanded", "false");
  await expect(mapPane).toBeHidden();
  await expect(separator).toBeHidden();
  await expect(pane).toBeVisible();
  await expect.poll(() => pane.evaluate(element => Math.abs(element.clientHeight - element.parentElement!.clientHeight))).toBeLessThanOrEqual(2);
  expect(await map.evaluate((element, original) => element === original && original.isConnected, mapNode)).toBe(true);
  await showMap.click();
  await expect(hideMap).toHaveAttribute("aria-expanded", "true");
  await expect(mapPane).toBeVisible();
  await expect(separator).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "ค้นหาสายทางบนแผนที่" })).toHaveValue(previousSearch);
  await page.getByRole("searchbox", { name: "ค้นหาสายทางบนแผนที่" }).clear();
  await expect.poll(async () => Math.abs((await pane.boundingBox())!.height - resizedHeight)).toBeLessThanOrEqual(2);
  expect(await map.evaluate((element, original) => element === original && original.isConnected, mapNode)).toBe(true);

  await page.setViewportSize({ width: 1024, height: 540 });
  await expect(separator).toBeVisible();
  await expect.poll(() => mapPane.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(220);
  await map.getByRole("button", { name: "เลเยอร์", exact: true }).click({ trial: true });
  await map.getByRole("button", { name: "สภาพอากาศย้อนหลัง", exact: true }).click({ trial: true });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await expect.poll(async () => Number(await separator.getAttribute("aria-valuenow")) <= Number(await separator.getAttribute("aria-valuemax"))).toBe(true);
  await page.setViewportSize({ width: 1024, height: 844 });
  await expect(separator).toBeVisible();
  await expect.poll(() => mapPane.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(200);
  for (const width of [1023, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(separator).toBeHidden();
    await expect(pane).toBeVisible();
    await expect.poll(() => pane.evaluate(element => Math.abs(element.getBoundingClientRect().width - element.parentElement!.clientWidth))).toBeLessThanOrEqual(1);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
  await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
  await expect(map).toBeVisible();
  await expect(pane).toBeHidden();
  expect(await map.evaluate((element, original) => element === original && original.isConnected, mapNode)).toBe(true);
  await page.getByRole("button", { name: "กลับไปส่วนกรอกฟอร์ม", exact: true }).click();
  await expect(pane).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(separator).toBeVisible();
  await expect.poll(async () => Math.abs((await pane.boundingBox())!.height - resizedHeight)).toBeLessThanOrEqual(2);
  await map.getByRole("button", { name: "พับแผงควบคุม", exact: true }).click();
  await expect(separator).toBeHidden();
  await expect(sidebar).toBeVisible();
  await expect(pane).toBeHidden();
  await map.locator("[data-hdms-map-pane-toggle]").click();
  await expect(separator).toBeVisible();
  await expect.poll(async () => Math.abs((await pane.boundingBox())!.height - resizedHeight)).toBeLessThanOrEqual(2);
  expect(await map.evaluate((element, original) => element === original && original.isConnected, mapNode)).toBe(true);
});

test("registry-launched adaptive editor keeps map and table mounted", async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto(base + "/admin/");
  await page.getByRole("button", { name: "รายงานภัยพิบัติ", exact: true }).click();
  const registry = page.getByRole("region", { name: "งานติดตามเหตุการณ์น้ำท่วม" });
  const tableNode = (await registry.elementHandle())!;
  const map = page.locator("[data-hdms-map]");
  const mapNode = (await map.elementHandle())!;
  const search = registry.getByRole("textbox", { name: "ค้นหาเหตุการณ์น้ำท่วม" });
  await search.fill("0042");
  const add = registry.getByRole("button", { name: "เพิ่มเหตุการณ์", exact: true });
  await add.click();
  const editor = page.getByRole("region", { name: "แบบฟอร์มจัดการข้อมูล" });
  await expect(editor).toBeVisible();
  await expect(registry).toBeVisible();
  await expect(search).toHaveValue("0042");
  expect(await registry.evaluate((element, original) => element === original && original.isConnected, tableNode)).toBe(true);
  expect(await map.evaluate((element, original) => element === original && original.isConnected, mapNode)).toBe(true);
  if (!isMobile) {
    const mapPane = page.locator("#admin-gis-map-pane");
    const [formBounds, mapBounds, registryBounds] = (await Promise.all([editor.boundingBox(), mapPane.boundingBox(), registry.boundingBox()]))!;
    expect(Math.abs(formBounds!.y - mapBounds!.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(formBounds!.width - mapBounds!.width)).toBeLessThanOrEqual(2);
    expect(formBounds!.x + formBounds!.width).toBeLessThanOrEqual(mapBounds!.x);
    expect(registryBounds!.y).toBeGreaterThanOrEqual(formBounds!.y + formBounds!.height);
    const split = page.getByRole("separator", { name: "ปรับความกว้างฟอร์มและแผนที่" });
    await split.press("ArrowRight");
    await expect.poll(async () => (await editor.boundingBox())!.width).toBeGreaterThan(formBounds!.width + 10);
  } else {
    await page.getByRole("button", { name: "แผนที่ GIS", exact: true }).click();
    await expect(map).toBeVisible();
    await expect(editor).toBeHidden();
    await page.getByRole("button", { name: "กลับไปส่วนกรอกฟอร์ม", exact: true }).click();
    await expect(editor).toBeVisible();
  }
  await editor.getByRole("button", { name: "กลับไปที่รายการ", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(search).toHaveValue("0042");
  await expect(add).toBeFocused();
  expect(await registry.evaluate((element, original) => element === original && original.isConnected, tableNode)).toBe(true);
  expect(await map.evaluate((element, original) => element === original && original.isConnected, mapNode)).toBe(true);
});

test("consolidated workspaces guard unsaved detour and preserve registry filters", async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto(base + "/admin/");
  const floodMenu = page.getByRole("button", { name: "รายงานภัยพิบัติ", exact: true }).filter({ visible: true });
  const detourMenu = page.getByRole("button", { name: "รายงานทางเลี่ยง", exact: true }).filter({ visible: true });
  await expect(floodMenu).toHaveAttribute("aria-current", "page");
  const floodSearch = page.getByRole("textbox", { name: "ค้นหาเหตุการณ์น้ำท่วม" });
  await floodSearch.fill("0042");
  await detourMenu.click();
  await page.getByRole("button", { name: "วาดทางเลี่ยงใหม่บนแผนที่", exact: true }).click();
  const editor = page.getByRole("region", { name: "แบบฟอร์มจัดการข้อมูล" });
  const name = editor.locator("#detour-route-name-input");
  await name.fill("ร่างทางเลี่ยงทดสอบ");
  await floodMenu.click();
  const confirm = page.getByRole("dialog", { name: "ออกจากการแก้ไขโดยไม่บันทึก?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "แก้ไขต่อ", exact: true }).click();
  await expect(name).toHaveValue("ร่างทางเลี่ยงทดสอบ");
  await floodMenu.click();
  await confirm.getByRole("button", { name: "ละทิ้งการเปลี่ยนแปลง", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(floodSearch).toHaveValue("0042");
  await expect(floodMenu).toHaveAttribute("aria-current", "page");
});

test("editor map toggle and desktop pane preferences survive reload without duplicating map", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop independent pane geometry");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base + "/admin/");
  await page.getByRole("button", { name: "เพิ่มเหตุการณ์", exact: true }).click();
  const editor = page.getByRole("region", { name: "แบบฟอร์มจัดการข้อมูล" });
  const registry = page.getByRole("region", { name: "งานติดตามเหตุการณ์น้ำท่วม" });
  const map = page.locator("[data-hdms-map]");
  const mapNode = (await map.elementHandle())!;
  const splitter = page.getByRole("separator", { name: "ปรับความกว้างฟอร์มและแผนที่" });
  await splitter.press("ArrowRight");
  await expect(splitter).toHaveAttribute("aria-valuenow", "55");
  await page.getByRole("button", { name: "ซ่อนแผนที่", exact: true }).click();
  await expect(map).toBeHidden();
  await expect(editor).toBeVisible();
  await expect(registry).toBeVisible();
  await page.getByRole("button", { name: "แสดงแผนที่", exact: true }).click();
  await expect(map).toBeVisible();
  await expect(splitter).toHaveAttribute("aria-valuenow", "55");
  expect(await map.evaluate((element, original) => element === original && original.isConnected, mapNode)).toBe(true);
  await editor.getByRole("button", { name: "กลับไปที่รายการ", exact: true }).click();
  await page.reload();
  await page.getByRole("button", { name: "เพิ่มเหตุการณ์", exact: true }).click();
  await expect(splitter).toHaveAttribute("aria-valuenow", "55");
});
