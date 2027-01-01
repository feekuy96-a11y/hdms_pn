import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

const snapshot = { updatedAt: "2026-11-25T00:00:00Z", floodRoutes: [], detourRoutes: [], highwayLayers: [], offices: [], mapStyles: null,
  timelineUpdates: [], mitigationProjects: [], systemSettings: { name: "หน่วยทดสอบ", org: "หน่วยทดสอบ", phone: "1586" } };
const modeNames = ["หาแนวเส้นทางอัตโนมัติ", "แนวเส้นบนแผนที่", "เครื่องมือปรับจุดดัดเส้น", "ย้อนกลับและคืนแนวเส้น"];

for (const mode of ["flood", "detour"] as const) {
  test(`${mode}: four bordered tool subframes retain calculation, adjustment and undo`, async ({ page, baseURL, isMobile }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    const roadCalls: Array<[number, number][]> = [];
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.route("**/functions/v1/hdms-api", route => {
      const { action, args } = route.request().method() === "POST" ? route.request().postDataJSON() : {};
      if (action === "computeGoogleDetourRouteAction") return route.fulfill({ json: { configured: false } });
      if (action === "snapRouteAction") {
        const [start, end] = args as [[number, number], [number, number]];
        roadCalls.push([start, end]);
        return route.fulfill({ json: [start, [(start[0] + end[0]) / 2 + .001, (start[1] + end[1]) / 2], end] });
      }
      if (action === "proxyOsrmRouteAction") {
        const pts = args[0].coords as [number, number][]; roadCalls.push(pts);
        const [start, end] = [pts[0], pts[pts.length - 1]];
        return route.fulfill({ json: { available: true, found: true, data: { routes: [
          { distance: 520, duration: 70, geometry: { type: "LineString", coordinates: [start, [(start[0] + end[0]) / 2 + .001, (start[1] + end[1]) / 2], end] } },
        ] } } });
      }
      return route.fulfill({ json: snapshot });
    });
    await page.goto(`${process.env.BASE_PATH || ""}/admin/`);
    if (isMobile) await page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true }).tap();
    else {
      const entry = page.getByRole("complementary").getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ });
      if (await entry.isVisible()) await entry.click();
    }
    if (mode === "detour") {
      await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
      await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("SHARED");
    }
    const frame = page.getByRole("group", { name: "จัดการเส้นบนแผนที่", exact: true });
    const [calc, geometry, points, cleanup] = modeNames.map(name => frame.getByRole("group", { name, exact: true }));
    await expect(frame).toHaveCSS("border-top-width", "2px");
    for (const group of [calc, geometry, points, cleanup]) {
      await expect(group).toBeVisible();
      await expect(group).toHaveCSS("border-top-width", "1px");
      await expect(group).toHaveCSS("border-top-style", "solid");
    }
    await expect(frame.locator(":scope > fieldset")).toHaveCount(4);
    await expect(calc.getByRole("button", { name: /Longdo/i })).toHaveCount(0);
    await expect(geometry.getByRole("button", { name: "ดัดเส้นอิสระ" })).toBeVisible();
    await expect(geometry.getByRole("button", { name: mode === "flood" ? "ตามแนวถนน" : "โหมดตามถนน", exact: true })).toBeVisible();
    await expect(points.getByRole("button", { name: "+ เพิ่มจุดดัดเส้น", exact: true })).toBeVisible();
    await expect(frame.getByRole("button", { name: "ล้างข้อมูลทั้งหมด" })).toHaveCount(0);
    const footer = page.getByRole("region", { name: "การบันทึกแบบฟอร์ม", exact: true });
    const clear = footer.getByRole("button", { name: "ล้างข้อมูลทั้งหมด" });
    const save = footer.getByRole("button", { name: /^บันทึก/ });
    await expect(footer).toHaveCount(1);
    await expect(page.getByRole("button", { name: "ล้างข้อมูลทั้งหมด", exact: true })).toHaveCount(1);
    await expect(save).toHaveCount(1);
    await expect(clear).toBeVisible();
    const [saveBox, clearBox] = (await Promise.all([save.boundingBox(), clear.boundingBox()]))!;
    expect(saveBox && clearBox && Math.abs(saveBox.y - clearBox.y)).toBeLessThanOrEqual(3);
    await expect(footer).toHaveCSS("position", isMobile ? "fixed" : "sticky");
    const footerEvidence = await footer.evaluate(el => {
      const bg = getComputedStyle(el).backgroundColor;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1, 1);
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width - 3, box.y + box.height - 3);
      return {
        alpha: ctx.getImageData(0, 0, 1, 1).data[3],
        hit: el.contains(hit),
        hitTag: hit?.tagName,
        hitClass: hit?.getAttribute("class"),
        bounds: {x: box.x, y: box.y, width: box.width, height: box.height},
        viewport: {width: innerWidth, height: innerHeight},
        background: bg,
      };
    });
    expect(footerEvidence.alpha, JSON.stringify(footerEvidence)).toBe(255);
    expect(footerEvidence.hit, JSON.stringify(footerEvidence)).toBe(true);
    const pinned = (await footer.boundingBox())!.y;
    await frame.scrollIntoViewIfNeeded();
    expect(Math.abs((await footer.boundingBox())!.y - pinned)).toBeLessThanOrEqual(3);
    for (const [label, value] of [["พิกัดจุด A", "6.8340, 101.1860"], ["พิกัดจุด B", "6.8390, 101.1920"]]) {
      const field = page.getByLabel(label, { exact: true });
      await field.fill(value);
      await field.blur();
    }
    const calculate = calc.getByRole("button", { name: mode === "flood" ? "คำนวณเส้นเกาะถนน" : "คำนวณตามถนน", exact: true });
    await calculate.click();
    await expect.poll(() => roadCalls.length).toBeGreaterThan(0);
    await points.getByRole("button", { name: mode === "flood" ? "แตะจุดกลางเส้นเพื่อเพิ่มจุด" : "เพิ่มจุดกึ่งกลางอัตโนมัติ" }).click();
    const list = page.getByLabel("รายการจุดดัดเส้น", { exact: true });
    await expect(list).toBeVisible();
    await cleanup.getByRole("button", { name: "ย้อนกลับ", exact: true }).click();
    await expect(list).toHaveCount(0);
    await geometry.getByRole("button", { name: "ดัดเส้นอิสระ" }).click();
    await expect(points.getByRole("button", { name: "+ เพิ่มจุดดัดอิสระ", exact: true })).toBeVisible();
    await expect(cleanup.getByRole("button", { name: "ทำซ้ำ" })).toBeDisabled();
    const a = page.getByLabel("พิกัดจุด A", { exact: true });
    const beforeClear = await a.inputValue();
    expect(beforeClear).toMatch(/^6\.8340?, 101\.1860?$/);
    await clear.click();
    const confirm = page.getByRole("dialog", { name: "ล้างข้อมูลทั้งหมด?" });
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "ยกเลิก", exact: true }).click();
    await expect(a).toHaveValue(beforeClear);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    const publish = page.getByRole("region", { name: "เลือกวิธีบันทึกและเผยแพร่", exact: true });
    const last = publish.getByRole("checkbox", { name: /บันทึกเป็นฉบับร่าง/ });
    await last.evaluate(el => {
      let pane = el.parentElement;
      while (pane && pane !== document.body) {
        if (/^(auto|scroll|overlay)$/.test(getComputedStyle(pane).overflowY) && pane.scrollHeight > pane.clientHeight) {
          pane.scrollTop = pane.scrollHeight;
        }
        pane = pane.parentElement;
      }
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    const [lastBox, pinnedBox] = await Promise.all([last.boundingBox(), footer.boundingBox()]);
    expect(lastBox!.y + lastBox!.height).toBeLessThanOrEqual(pinnedBox!.y);
    await expect(last).toBeInViewport();
    await footer.screenshot({ path: testInfo.outputPath(`${mode}-opaque-footer.png`) });
    await frame.screenshot({ path: testInfo.outputPath(`${mode}-tool-frames.png`) });
  });
}
