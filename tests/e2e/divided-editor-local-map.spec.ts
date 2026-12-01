import { expect, test } from "@playwright/test";
import { selectValue } from "./helpers/select-value";

const feed = {
  updatedAt: "2026-11-26T07:00:00.000Z", floodRoutes: [], detourRoutes: [], highwayLayers: [],
  offices: [], timelineUpdates: [], mitigationProjects: [],
  systemSettings: { name: "แผนที่ทดสอบ", org: "หน่วยงานทดสอบ", phone: "1586" },
};

test("divided preview map/touch edits only active local side and dismiss restores the original", async ({ page, isMobile, baseURL }) => {
  test.skip(process.env.NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_DRAFT !== "1");
  const origin = new URL(baseURL!).origin;
  const calls: string[] = [];
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route(/\/functions\/v1\/hdms-api\/?$/, route => {
    const body = route.request().method() === "POST" ? route.request().postDataJSON() : {};
    if (body.action) calls.push(body.action);
    return route.fulfill({ json: feed });
  });
  await page.goto(`${process.env.BASE_PATH ?? ""}/admin/`);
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
  const map = page.locator("[data-hdms-map] .leaflet-container, .leaflet-container[data-hdms-map]").first();
  const appSave = page.getByRole("button", { name: /บันทึกทางเลี่ยงเข้าสู่ระบบสารสนเทศ/ });
  await expect(appSave).toHaveCount(0);
  await local.getByRole("button", { name: "แก้ร่าง A → B", exact: true }).click();
  const a = local.getByRole("region", { name: "แผงแก้ร่างทิศ A → B", exact: true });
  const startA = a.getByRole("textbox", { name: /^ต้นทาง A/ });
  const endB = a.getByRole("textbox", { name: /^ปลายทาง B/ });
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
  await pick("เลือก ต้นทาง A บนแผนที่", 0.55);
  await expect(startA).toHaveValue(/^-?\d+\.\d+, -?\d+\.\d+$/);
  await expect(endB).toHaveValue("");
  await pick("เลือก ปลายทาง B บนแผนที่", 0.69);
  await expect(endB).toHaveValue(/^-?\d+\.\d+, -?\d+\.\d+$/);
  const [start, end] = await Promise.all([startA.inputValue(), endB.inputValue()]);
  expect(start).not.toBe(end);
  if (isMobile) await mapTab.tap();
  const mid = map.locator(".doh-vertex-mid").first();
  await expect(mid).toBeVisible();
  if (isMobile) await mid.tap();
  else await mid.click();
  if (isMobile) await formTab.tap();
  await expect.poll(async () => (await path.inputValue()).split("\n").length).toBe(3);
  await a.getByRole("button", { name: "เก็บร่างทิศนี้ในหน้านี้" }).click();

  await local.getByRole("button", { name: "แก้ร่าง B → A", exact: true }).click();
  const b = local.getByRole("region", { name: "แผงแก้ร่างทิศ B → A", exact: true });
  const startB = b.getByRole("textbox", { name: /^ต้นทาง B/ });
  await expect(startB).toHaveValue("");
  await pick("เลือก ต้นทาง B บนแผนที่", 0.74);
  await expect(startB).toHaveValue(/^-?\d+\.\d+, -?\d+\.\d+$/);
  await b.getByRole("button", { name: "ยกเลิกการแก้ฝั่งนี้" }).click();
  await local.getByRole("button", { name: "แก้ร่าง B → A", exact: true }).click();
  await expect(startB).toHaveValue("");
  await b.getByRole("button", { name: "ยกเลิกการแก้ฝั่งนี้" }).click();
  await local.getByRole("button", { name: "แก้ร่าง A → B", exact: true }).click();
  await expect(startA).toHaveValue(start);
  await expect(endB).toHaveValue(end);
  await expect.poll(async () => (await path.inputValue()).split("\n").length).toBe(3);
  await a.getByRole("button", { name: "ยกเลิกการแก้ฝั่งนี้" }).click();
  await expect(page.getByLabel("พิกัดจุด A", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("พิกัดจุด B", { exact: true })).toHaveValue("");
  expect(calls.some(s => /upsert|uploadExternal|snapRoute|proxyOsrm|computeGoogle/i.test(s))).toBe(false);
  await selectValue(page, { name: "รูปแบบเส้นทางเลี่ยง", exact: true }).selectOption("SHARED");
  await expect(local).toHaveCount(0);
  await expect(appSave).toBeVisible();
});
