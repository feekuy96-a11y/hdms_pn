import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

const feed = {
  updatedAt: "2026-11-26T07:00:00.000Z", floodRoutes: [], detourRoutes: [], highwayLayers: [],
  offices: [], timelineUpdates: [], mitigationProjects: [],
  systemSettings: { name: "แผนที่ทดสอบ", org: "หน่วยงานทดสอบ", phone: "1586" },
};

test("divided preview map/touch edits only active local side and dismiss restores the original", async ({ page, isMobile, baseURL }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_DRAFT === "0");
  const origin = new URL(baseURL!).origin;
  const calls: string[] = [];
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route(/\/functions\/v1\/hdms-api\/?$/, route => {
    const body = route.request().method() === "POST" ? route.request().postDataJSON() : {};
    if (body.action) calls.push(body.action);
    return route.fulfill({ json: feed });
  });
  await page.goto(`${process.env.BASE_PATH ?? ""}/admin/?preview=divided-detour`);
  const formTab = page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true });
  const mapTab = page.getByRole("button", { name: "แผนที่ GIS", exact: true });
  if (isMobile) {
    if (await formTab.isVisible()) await formTab.tap();
    else await page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" }).getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ }).tap();
  } else {
    await page.getByRole("complementary").getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ }).click();
  }
  await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("DIVIDED");
  const directions = page.getByRole("group", { name: "ทิศทางการเดินรถของทางเลี่ยง (A-B / B-A)" });
  await directions.getByRole("button", { name: /ไป-กลับ/ }).click();
  const local = page.getByRole("region", { name: "แก้ร่างทางเลี่ยงแยกฝั่ง", exact: true });
  await local.getByLabel(/ฝั่งถนนจริงของทิศ/).selectOption("left");
  const map = page.locator("[data-hdms-map] .leaflet-container, .leaflet-container[data-hdms-map]").first();
  const appSave = page.getByRole("button", { name: /บันทึกทางเลี่ยงเข้าสู่ระบบสารสนเทศ/ });
  await expect(appSave).toHaveCount(0);
  await local.getByRole("button", { name: "ซ้ายทาง · A → B", exact: true }).click();
  const a = local.getByRole("region", { name: "แผงแก้ร่างทิศ A → B", exact: true });
  const startA = a.getByRole("textbox", { name: /^ต้นทาง A/ });
  const endB = a.getByRole("textbox", { name: /^ปลายทาง B/ });
  await a.getByText("กรอกพิกัดแนวเส้นเพิ่มเติม", { exact: true }).click();
  const path = a.getByRole("textbox", { name: /^แนวเส้นร่าง/ });
  async function pick(label: string, ratio: number) {
    await local.getByRole("button", { name: label, exact: true }).click();
    await expect(map).toBeVisible();
    await expect(map).toHaveCSS("cursor", "crosshair");
    const size = (await map.boundingBox())!;
    const position = { x: Math.round(size.width * ratio), y: Math.round(size.height * 0.52) };
    if (isMobile) await map.tap({ position });
    else await map.click({ position });
    if (isMobile && !await local.isVisible()) await formTab.tap();
  }
  await pick("เลือกจุด A", 0.55);
  await expect(startA).toHaveValue(/^-?\d+\.\d+, -?\d+\.\d+$/);
  await expect(endB).toHaveValue("");
  await pick("เลือกจุด B", 0.69);
  await expect(endB).toHaveValue(/^-?\d+\.\d+, -?\d+\.\d+$/);
  const [start, end] = await Promise.all([startA.inputValue(), endB.inputValue()]);
  expect(start).not.toBe(end);
  if (isMobile) await mapTab.tap();
  const mid = map.locator(".doh-vertex-mid").first();
  await expect(mid).toBeVisible();
  if (isMobile) await mid.tap();
  else await mid.click();
  if (isMobile) await formTab.tap();
  const points = async () => (await path.inputValue()).split("\n");
  await expect.poll(async () => (await points()).length).toBe(3);
  const originalThree = await path.inputValue();
  const undo = a.getByRole("button", { name: "ย้อนกลับ", exact: true });
  const redo = a.getByRole("button", { name: "ทำซ้ำ", exact: true });
  await a.getByRole("button", { name: "เพิ่มจุดกึ่งกลางอัตโนมัติ", exact: true }).click();
  await expect.poll(async () => (await points()).length).toBe(4);
  await undo.click();
  await expect(path).toHaveValue(originalThree);
  await redo.click();
  await expect.poll(async () => (await points()).length).toBe(4);
  await undo.click();
  await expect(path).toHaveValue(originalThree);

  await a.getByRole("button", { name: "ลบจุดดัด", exact: true }).click();
  if (isMobile) await mapTab.tap();
  const between = map.locator(".doh-vertex-handle").nth(1);
  await expect(between).toBeVisible();
  if (isMobile) await between.tap();
  else await between.click();
  if (isMobile) await formTab.tap();
  await expect.poll(async () => (await points()).length).toBe(2);
  await undo.click();
  await expect(path).toHaveValue(originalThree);

  const [originalLat, originalLon] = end.split(", ").map(Number);
  const movedEnd = `${(originalLat + 0.0001).toFixed(6)}, ${originalLon}`;
  await endB.fill(movedEnd);
  await endB.blur();
  await expect.poll(async () => (await points()).at(-1)?.split(", ").map(Number)).toEqual(movedEnd.split(", ").map(Number));
  await undo.click();
  await expect(endB).toHaveValue(end);
  await expect(path).toHaveValue(originalThree);

  // Restore only geometry (and only this direction), not the already entered advice.
  const advice = a.getByRole("textbox", { name: /คำแนะนำการเดินทางทิศนี้/ });
  await advice.fill("คำแนะนำแยกขาไป");
  await a.getByRole("button", { name: "คืนค่าแนวเดิม", exact: true }).click();
  await expect(startA).toHaveValue("");
  await expect(endB).toHaveValue("");
  await expect(advice).toHaveValue("คำแนะนำแยกขาไป");
  await undo.click();
  await expect(path).toHaveValue(originalThree);
  await a.getByRole("button", { name: "เก็บร่างทิศนี้ในหน้านี้" }).click();

  await local.getByRole("button", { name: "ขวาทาง · B → A", exact: true }).click();
  const b = local.getByRole("region", { name: "แผงแก้ร่างทิศ B → A", exact: true });
  const startB = b.getByRole("textbox", { name: /^ต้นทาง B/ });
  await expect(startB).toHaveValue("");
  await pick("เลือกจุด B", 0.74);
  await expect(startB).toHaveValue(/^-?\d+\.\d+, -?\d+\.\d+$/);
  await b.getByRole("button", { name: "ยกเลิกการแก้ฝั่งนี้" }).click();
  await local.getByRole("button", { name: "ขวาทาง · B → A", exact: true }).click();
  await expect(startB).toHaveValue("");
  const endA = b.getByRole("textbox", { name: /^ปลายทาง A/ });
  await pick("เลือกจุด B", 0.73);
  await pick("เลือกจุด A", 0.60);
  const reverseStart = await startB.inputValue();
  expect(reverseStart).not.toBe(end);
  await expect(endA).not.toHaveValue(start);
  await b.getByText("กรอกพิกัดแนวเส้นเพิ่มเติม", { exact: true }).click();
  const reversePath = b.getByRole("textbox", { name: /^แนวเส้นร่าง/ });
  await b.getByRole("button", { name: "เพิ่มจุดกึ่งกลางอัตโนมัติ", exact: true }).click();
  await expect.poll(async () => (await reversePath.inputValue()).split("\n").length).toBe(3);
  await expect(b.getByRole("button", { name: "ย้อนกลับ", exact: true })).toBeEnabled();
  await b.getByRole("button", { name: "เก็บร่างทิศนี้ในหน้านี้" }).click();
  await local.getByRole("button", { name: "ซ้ายทาง · A → B", exact: true }).click();
  await expect(startA).toHaveValue(start);
  await expect(endB).toHaveValue(end);
  await a.getByText("กรอกพิกัดแนวเส้นเพิ่มเติม", { exact: true }).click();
  await expect(path).toHaveValue(originalThree);
  await expect(advice).toHaveValue("คำแนะนำแยกขาไป");
  await a.getByRole("button", { name: "ยกเลิกการแก้ฝั่งนี้" }).click();
  await expect(page.getByLabel("พิกัดจุด A", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("พิกัดจุด B", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "ออกจากพรีวิว", exact: true }).click();
  await expect(page.getByLabel("พิกัดจุด A", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("พิกัดจุด B", { exact: true })).toHaveValue("");
  expect(calls.some(s => /upsert|uploadExternal|snapRoute|proxyOsrm|computeGoogle/i.test(s))).toBe(false);
  await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("SHARED");
  await expect(local).toHaveCount(0);
  await expect(appSave).toBeVisible();
});

test("divided local photos and notes remain independent across four endpoint slots", async ({ page, isMobile, baseURL }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_DRAFT === "0");
  const origin = new URL(baseURL!).origin;
  const calls: string[] = [];
  await page.addInitScript(() => {
    const live = new Set<string>();
    const create = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    URL.createObjectURL = function (object) {
      const url = create.call(URL, object);
      if (object instanceof File && object.name.startsWith("fixture-")) live.add(url);
      return url;
    };
    URL.revokeObjectURL = function (url) {
      live.delete(url);
      revoke.call(URL, url);
    };
    Object.defineProperty(window, "__hdmsPhotoLive", { value: live });
  });
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route(/\/functions\/v1\/hdms-api\/?$/, route => {
    const body = route.request().method() === "POST" ? route.request().postDataJSON() : {};
    if (body.action) calls.push(body.action);
    return route.fulfill({ json: feed });
  });
  await page.goto(`${process.env.BASE_PATH ?? ""}/admin/?preview=divided-detour`);
  const formTab = page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true });
  if (isMobile) {
    if (await formTab.isVisible()) await formTab.tap();
    else await page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" }).getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ }).tap();
  } else await page.getByRole("complementary").getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ }).click();
  await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("DIVIDED");
  await page.getByRole("group", { name: "ทิศทางการเดินรถของทางเลี่ยง (A-B / B-A)" }).getByRole("button", { name: /ไป-กลับ/ }).click();
  const local = page.getByRole("region", { name: "แก้ร่างทางเลี่ยงแยกฝั่ง", exact: true });
  await local.getByLabel(/ฝั่งถนนจริงของทิศ/).selectOption("left");
  const open = async (direction: "A → B" | "B → A") => {
    const button = local.getByRole("button", { name: `${direction === "A → B" ? "ซ้ายทาง" : "ขวาทาง"} · ${direction}`, exact: true });
    if (isMobile) await button.tap();
    else await button.click();
    return local.getByRole("region", { name: `แผงแก้ร่างทิศ ${direction}`, exact: true });
  };
  const a = () => open("A → B"), b = () => open("B → A");
  const save = () => local.getByRole("button", { name: "เก็บร่างทิศนี้ในหน้านี้" }).click();
  const cancel = () => local.getByRole("button", { name: "ยกเลิกการแก้ฝั่งนี้" }).click();
  const liveCount = () => page.evaluate(() =>
    (window as Window & { __hdmsPhotoLive?: Set<string> }).__hdmsPhotoLive?.size);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1cAAAAASUVORK5CYII=", "base64");
  const showPoint = async (panel: Awaited<ReturnType<typeof open>>, point: string) => {
    const [role,letter] = point.split(" ");
    const tab=panel.getByRole("group",{name:"เลือกจุดเพื่อกรอกข้อมูลภาพ",exact:true})
      .getByRole("button",{name:`จุด ${letter} (${role})`,exact:true});
    if(isMobile)await tab.tap();else await tab.click();
    await expect(tab).toHaveAttribute("aria-pressed","true");
  };
  const attach = async (panel: Awaited<ReturnType<typeof open>>, point: string, filename: string) => {
    await showPoint(panel,point);
    await panel.getByLabel("รูป" + point, { exact: true }).setInputFiles({ name: filename, mimeType: "image/png", buffer: png });
    const img = panel.getByRole("img", { name: "พรีวิวรูป " + point });
    await expect(img).toHaveAttribute("src", /^blob:/);
    await expect.poll(() => img.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await expect(panel.getByText(filename, { exact: true })).toBeVisible();
  };

  let forward = await a();
  await attach(forward, "ต้นทาง A", "fixture-a-start.png");
  await attach(forward, "ปลายทาง B", "fixture-a-end.png");
  await showPoint(forward,"ต้นทาง A");
  await forward.getByLabel("คำบรรยายต้นทาง A", { exact: true }).fill("คำบรรยาย A ไป");
  await showPoint(forward,"ปลายทาง B");
  await forward.getByLabel("คำบรรยายปลายทาง B", { exact: true }).fill("ปลายทางฝั่งไป");
  await forward.getByLabel("หมายเหตุสำหรับทิศนี้").fill("ข้อมูลขาไป");
  await expect.poll(liveCount).toBe(1);
  await save();
  await expect.poll(liveCount).toBe(0);

  let reverse = await b();
  await expect(reverse.getByRole("img")).toHaveCount(0);
  await attach(reverse, "ต้นทาง B", "fixture-b-start.png");
  await attach(reverse, "ปลายทาง A", "fixture-b-end.png");
  await showPoint(reverse,"ต้นทาง B");
  await reverse.getByLabel("คำบรรยายต้นทาง B", { exact: true }).fill("คำบรรยาย B กลับ");
  await showPoint(reverse,"ปลายทาง A");
  await reverse.getByLabel("คำบรรยายปลายทาง A", { exact: true }).fill("ปลายทางฝั่งกลับ");
  await save();
  await expect.poll(liveCount).toBe(0);

  forward = await a();
  await expect(forward.getByText("fixture-a-start.png", { exact: true })).toBeVisible();
  await showPoint(forward,"ปลายทาง B");
  await expect(forward.getByText("fixture-a-start.png", { exact: true })).toHaveCount(0);
  await expect.poll(liveCount).toBe(1);
  await expect(forward.getByText("fixture-a-end.png", { exact: true })).toBeVisible();
  await showPoint(forward,"ต้นทาง A");
  await forward.getByLabel("รูปต้นทาง A", { exact: true }).setInputFiles({
    name: "fixture-not-an-image.txt", mimeType: "text/plain", buffer: Buffer.from("not an image"),
  });
  await expect(forward.getByText(/เลือกไฟล์ PNG, JPEG หรือ WebP/)).toBeVisible();
  await expect(forward.getByText("fixture-a-start.png", { exact: true })).toBeVisible();
  await showPoint(forward,"ต้นทาง A");
  await expect(forward.getByLabel("คำบรรยายต้นทาง A", { exact: true })).toHaveValue("คำบรรยาย A ไป");
  await showPoint(forward,"ปลายทาง B");
  await expect(forward.getByLabel("คำบรรยายปลายทาง B", { exact: true })).toHaveValue("ปลายทางฝั่งไป");
  await expect(forward.getByLabel("หมายเหตุสำหรับทิศนี้")).toHaveValue("ข้อมูลขาไป");
  await attach(forward, "ต้นทาง A", "fixture-replacement.png");
  await expect.poll(liveCount).toBe(1);
  await cancel();
  await expect.poll(liveCount).toBe(0);
  forward = await a();
  await expect(forward.getByText("fixture-a-start.png", { exact: true })).toBeVisible();
  await expect(forward.getByText("fixture-replacement.png")).toHaveCount(0);
  await forward.getByRole("button", { name: "ลบรูปต้นทาง A", exact: true }).click();
  await expect.poll(liveCount).toBe(0);
  await expect(forward.getByText("fixture-a-start.png",{exact:true})).toHaveCount(0);
  await showPoint(forward,"ปลายทาง B");
  await expect(forward.getByText("fixture-a-end.png", { exact: true })).toBeVisible();
  await showPoint(forward,"ต้นทาง A");
  await expect(forward.getByLabel("คำบรรยายต้นทาง A", { exact: true })).toHaveValue("คำบรรยาย A ไป");
  await save();
  await expect.poll(liveCount).toBe(0);
  reverse = await b();
  await expect(reverse.getByText("fixture-b-start.png", { exact: true })).toBeVisible();
  await showPoint(reverse,"ปลายทาง A");
  await expect(reverse.getByText("fixture-b-end.png", { exact: true })).toBeVisible();
  await showPoint(reverse,"ต้นทาง B");
  await expect(reverse.getByLabel("คำบรรยายต้นทาง B", { exact: true })).toHaveValue("คำบรรยาย B กลับ");
  await showPoint(reverse,"ปลายทาง A");
  await expect(reverse.getByLabel("คำบรรยายปลายทาง A", { exact: true })).toHaveValue("ปลายทางฝั่งกลับ");
  await cancel();
  await expect.poll(liveCount).toBe(0);
  expect(calls.some(s => /uploadExternal|upsert/i.test(s))).toBe(false);
});

test("ordinary admin discovers compact preview on demand and exit preserves the normal draft", async ({ page, isMobile, baseURL }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_DRAFT === "0");
  const origin = new URL(baseURL!).origin;
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route(/\/functions\/v1\/hdms-api\/?$/, route => route.fulfill({ json: feed }));
  const path = `${process.env.BASE_PATH ?? ""}/admin/`;
  const go = async (suffix: string) => {
    await page.goto(path + suffix);
    const formTab = page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true });
    if (isMobile) {
      if (await formTab.isVisible()) await formTab.tap();
      else await page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" }).getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ }).tap();
    } else await page.getByRole("complementary").getByRole("button", { name: /รายงานสถานการณ์น้ำท่วม/ }).click();
    await expect(page.getByRole("button", { name: "ทดลองแบบฟอร์มแยกฝั่ง", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "บันทึกเหตุการณ์", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "ทางเลี่ยง", exact: true }).click();
  };
  const select = () => selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true });
  const banner = page.getByRole("complementary", { name: "พรีวิวร่างทางเลี่ยง", exact: true });
  const panel = page.getByRole("region", { name: "แก้ร่างทางเลี่ยงแยกฝั่ง", exact: true });
  const save = page.getByRole("button", { name: /บันทึกทางเลี่ยงเข้าสู่ระบบสารสนเทศ/ });
  const enter = page.getByRole("button", { name: "ทดลองแบบฟอร์มแยกฝั่ง", exact: true });
  const legacyA = page.getByLabel("พิกัดจุด A", { exact: true });
  await go("");
  await select().selectOption("SHARED");
  await expect(enter).toHaveCount(0);
  await expect(save).toBeVisible();
  await select().selectOption("DIVIDED");
  await expect(panel).toHaveCount(0);
  await expect(banner).toHaveCount(0);
  await expect(save).toBeVisible();
  await legacyA.fill("6.8, 101.4");
  await legacyA.blur();
  if (isMobile) await enter.tap(); else await enter.click();
  await expect(page).toHaveURL(url => url.searchParams.get("preview") === "divided-detour");
  await expect(panel).toBeVisible();
  await expect(banner).toBeVisible();
  await expect(save).toHaveCount(0);
  await expect(legacyA).toHaveCount(0);
  await expect(page.getByRole("region", { name: "คำแนะนำเส้นทางเลี่ยง", exact: true })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: /ยังไม่ระบุฝั่ง/ }).first()).toBeDisabled();
  await panel.getByLabel(/ฝั่งถนนจริงของทิศ/).selectOption("right");
  await panel.getByRole("button", { name: "ขวาทาง · A → B", exact: true }).click();
  const guidance = panel.getByRole("textbox", { name: "คำแนะนำการเดินทางทิศนี้ (ร่าง)", exact: true });
  await guidance.fill("คำแนะนำร่างขาไปเท่านั้น");
  await panel.getByRole("button", { name: "เก็บร่างทิศนี้ในหน้านี้" }).click();
  await panel.getByRole("button", { name: "ซ้ายทาง · B → A", exact: true }).click();
  await expect(guidance).toHaveValue("");
  await panel.getByRole("button", { name: "ยกเลิกการแก้ฝั่งนี้" }).click();
  await panel.getByRole("button", { name: "ขวาทาง · A → B", exact: true }).click();
  await expect(guidance).toHaveValue("คำแนะนำร่างขาไปเท่านั้น");
  await banner.getByRole("button", { name: "ออกจากพรีวิว" }).click();
  await expect(page).toHaveURL(url => !url.searchParams.has("preview"));
  await expect(panel).toHaveCount(0);
  await expect(save).toBeVisible();
  await expect(legacyA).toHaveValue("6.8, 101.4");
});

test("opt-in URL keeps existing detour map editing in the deployed legacy form", async ({ page, isMobile, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route(/\/functions\/v1\/hdms-api\/?$/, route => route.fulfill({ json: {
    ...feed, detourRoutes: [{
      id: "D-SYNTHETIC-EDIT", route_name: "ทางเลี่ยงจำลองสำหรับทดสอบการแก้เดิม", direction_mode: "TWO_WAY",
      lat_start: 6.81, lon_start: 101.20, lat_end: 6.84, lon_end: 101.26,
      coordinates_json: [[101.20, 6.81], [101.26, 6.84]],
      reverse_coordinates_json: [[101.26, 6.841], [101.20, 6.811]], is_active: true,
    }],
  } }));
  await page.goto(`${process.env.BASE_PATH ?? ""}/admin/?preview=divided-detour`);
  if (isMobile) {
    await page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" })
      .getByRole("button", { name: "รายการทางเลี่ยง", exact: true }).tap();
  } else {
    await page.getByRole("complementary").getByRole("button", { name: /รายการทางเลี่ยง/ }).click();
  }
  await page.getByRole("button", { name: "แก้ไข", exact: true }).first().click();
  await page.getByRole("button", { name: "เปิดเครื่องมือวาดแผนที่" }).click();
  const formTab = page.getByRole("button", { name: "ฟอร์มข้อมูล", exact: true });
  if (isMobile && await formTab.isVisible()) await formTab.tap();
  await expect(page.getByLabel("พิกัดจุด A", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "แก้ร่างทางเลี่ยงแยกฝั่ง", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "ทดลองแบบฟอร์มแยกฝั่ง", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "บันทึกการแก้ไขทางเลี่ยง", exact: true })).toBeVisible();
});
